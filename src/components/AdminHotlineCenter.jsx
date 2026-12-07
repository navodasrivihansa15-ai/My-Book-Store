import React, { useState, useEffect, useRef, useMemo } from 'react';
import { supabase } from '../supabaseClient'; // Adjust path if needed
import { logStaffAction } from '../utils/staffActivityTracker'; // Adjust path if needed
import CallAgentRoleManager from './CallAgentRoleManager';
import AndroidPhoneBridgeSetup from './AndroidPhoneBridgeSetup';

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

const ALLOWED_AGENT_ROLES = ['STAFF', 'ADMIN', 'SUPER_ADMIN', 'OWNER', 'CASHIER'];

const QUICK_ACTIONS = [
  'Book Order Placed',
  'Order Tracking Shared',
  'Stock Availability Checked',
  'Book Request Added',
  'Callback Completed',
  'Escalated to Owner'
];

export default function AdminHotlineCenter({ currentUser }) {
  const agentName = String(currentUser?.full_name || currentUser?.username || 'Staff Agent').trim();
  const agentRole = String(currentUser?.role || 'STAFF').toUpperCase();
  const isOwnerOrAdmin = ['OWNER', 'SUPER_ADMIN', 'ADMIN'].includes(agentRole);

  // Tabs: 'MY_QUEUE' | 'VOICEMAILS' | 'ALL_RECORDS' | 'OWNER_BACKUP' | 'MANAGE_AGENTS'
  const [activeTab, setActiveTab] = useState('MY_QUEUE');
  const [isAuthorizedCallAgent, setIsAuthorizedCallAgent] = useState(false);
  const [checkingRole, setCheckingRole] = useState(true);
  const isCallAgentRef = useRef(false);

  useEffect(() => {
    isCallAgentRef.current = isAuthorizedCallAgent;
  }, [isAuthorizedCallAgent]);

  const checkMyCallAgentStatus = async () => {
    try {
      const { data } = await supabase
        .from('hotline_agents')
        .select('is_call_agent')
        .ilike('agent_name', agentName)
        .maybeSingle();

      const allowed = Boolean(data?.is_call_agent);
      setIsAuthorizedCallAgent(allowed);

      // If Admin/Owner doesn't have Call Agent role yet, default them to the Manager tab so they aren't blocked
      if (!allowed && isOwnerOrAdmin) {
        setActiveTab((prev) => (prev === 'MY_QUEUE' ? 'MANAGE_AGENTS' : prev));
      }
    } catch (e) {
      setIsAuthorizedCallAgent(false);
    } finally {
      setCheckingRole(false);
    }
  };

  useEffect(() => {
    checkMyCallAgentStatus();
  }, [agentName]);

  const [isReceptionOnline, setIsReceptionOnline] = useState(true);
  const [onlineAgents, setOnlineAgents] = useState([]);

  const [incomingCall, setIncomingCall] = useState(null);
  const [livePhoneCall, setLivePhoneCall] = useState(null);
  const [phoneCallerHistoryCount, setPhoneCallerHistoryCount] = useState(0);
  const livePhoneCallRef = useRef(null);

  useEffect(() => {
    livePhoneCallRef.current = livePhoneCall;
  }, [livePhoneCall]);
  const [activeCall, setActiveCall] = useState(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  const [callsLog, setCallsLog] = useState([]);
  const [voicemails, setVoicemails] = useState([]);
  const [loading, setLoading] = useState(true);

  // Action Logger Modal State (Logs actions to DB + Owner's Staff Activity Vault!)
  const [actionModalItem, setActionModalItem] = useState(null); // { type: 'CALL'|'VOICEMAIL', record }
  const [actionTaken, setActionTaken] = useState('');
  const [resolutionStatus, setResolutionStatus] = useState('RESOLVED');
  const [actionNotes, setActionNotes] = useState('');
  const [savingAction, setSavingAction] = useState(false);

  // Refs for Realtime safety (prevents stale closures)
  const isOnlineRef = useRef(true);
  const incomingCallRef = useRef(null);
  const activeCallRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const rtcChannelRef = useRef(null);
  const pendingIceRef = useRef([]);
  const ringIntervalRef = useRef(null);
  const timerRef = useRef(null);

  useEffect(() => {
    isOnlineRef.current = isReceptionOnline;
  }, [isReceptionOnline]);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  // --- 1. REGISTER & HEARTBEAT THIS AGENT FOR FAIR LOAD BALANCING ---
  const syncAgentPresence = async (onlineStatus) => {
    if (!ALLOWED_AGENT_ROLES.includes(agentRole) || !isCallAgentRef.current) return;
    try {
      await supabase
        .from('hotline_agents')
        .update({
          is_online: onlineStatus,
          last_ping_at: new Date().toISOString()
        })
        .ilike('agent_name', agentName)
        .eq('is_call_agent', true);
    } catch (e) {}
  };

  useEffect(() => {
    isCallAgentRef.current = isAuthorizedCallAgent;
    syncAgentPresence(isReceptionOnline);
    const pingInterval = setInterval(() => {
      syncAgentPresence(isOnlineRef.current);
    }, 30000);

    const handleOffline = () => syncAgentPresence(false);
    window.addEventListener('beforeunload', handleOffline);

    return () => {
      clearInterval(pingInterval);
      window.removeEventListener('beforeunload', handleOffline);
      syncAgentPresence(false);
    };
  }, [agentName, agentRole, isReceptionOnline, isAuthorizedCallAgent]);

  // --- 2. FETCH DATA & ONLINE AGENTS ---
  const fetchHotlineData = async () => {
    setLoading(true);
    try {
      const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const [callsRes, vmRes, agentsRes] = await Promise.all([
        supabase.from('hotline_calls').select('*').order('started_at', { ascending: false }).limit(150),
        supabase.from('hotline_voicemails').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('hotline_agents').select('*').eq('is_online', true).eq('is_call_agent', true).gte('last_ping_at', twoMinsAgo)
      ]);
      if (callsRes.data) setCallsLog(callsRes.data);
      if (vmRes.data) setVoicemails(vmRes.data);
      if (agentsRes.data) setOnlineAgents(agentsRes.data);
    } catch (e) {
      console.error('Hotline fetch error:', e);
    } finally {
      setLoading(false);
    }
  };

  // --- 3. RINGTONE ---
  const startAdminRingtone = () => {
    stopAdminRingtone();
    const playRing = () => {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520, ctx.currentTime);
        osc.frequency.setValueAtTime(680, ctx.currentTime + 0.15);
        gain.gain.value = 0.12;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.45);
        setTimeout(() => ctx.close(), 600);
      } catch (e) {}
    };
    playRing();
    ringIntervalRef.current = setInterval(playRing, 1800);
  };

  const stopAdminRingtone = () => {
    if (ringIntervalRef.current) {
      clearInterval(ringIntervalRef.current);
      ringIntervalRef.current = null;
    }
  };

  // --- 4. REALTIME LISTENERS (ONLY RING CALLS FAIRLY ASSIGNED TO THIS AGENT OR UNASSIGNED!) ---
  useEffect(() => {
    fetchHotlineData();

    const dbSub = supabase
      .channel('admin-hotline-fair-queue')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'hotline_calls' },
        (payload) => {
          const newCall = payload.new;
          setCallsLog((prev) => [newCall, ...prev]);

          if (
            newCall.source === 'ANDROID_PHONE' &&
            newCall.status === 'RINGING' &&
            (isCallAgentRef.current || isOwnerOrAdmin)
          ) {
            setLivePhoneCall(newCall);
            // Lookup how many previous calls this phone number has made
            supabase
              .from('hotline_calls')
              .select('id', { count: 'exact', head: true })
              .eq('caller_phone', newCall.caller_phone)
              .then(({ count }) => setPhoneCallerHistoryCount(Math.max(0, (count || 1) - 1)));
          }

          const isAssignedToMe =
            !newCall.assigned_agent ||
            newCall.assigned_agent.toLowerCase() === agentName.toLowerCase();

          if (
            isCallAgentRef.current &&
            isAssignedToMe &&
            newCall.status === 'RINGING' &&
            newCall.source === 'WEB_WEBRTC' &&
            isOnlineRef.current &&
            !activeCallRef.current &&
            !incomingCallRef.current
          ) {
            setIncomingCall(newCall);
            startAdminRingtone();
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'hotline_calls' },
        (payload) => {
          const updated = payload.new;
          setCallsLog((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));

          if (updated.source === 'ANDROID_PHONE' && livePhoneCallRef.current?.id === updated.id) {
            if (updated.status === 'ACTIVE') {
              setLivePhoneCall(updated);
            } else if (updated.status === 'ENDED' || updated.status === 'MISSED') {
              setLivePhoneCall(updated);
              // Auto-clear ended/missed banner after 12 seconds so agent still sees it briefly
              setTimeout(() => {
                setLivePhoneCall((curr) => (curr?.id === updated.id ? null : curr));
              }, 12000);
            }
          }

          if (incomingCallRef.current?.id === updated.id && updated.status !== 'RINGING') {
            stopAdminRingtone();
            setIncomingCall(null);
          }

          // If a queued call assigned to me got promoted to RINGING, ring it now!
          const isAssignedToMe =
            updated.assigned_agent &&
            updated.assigned_agent.toLowerCase() === agentName.toLowerCase();

          if (
            isCallAgentRef.current &&
            isAssignedToMe &&
            updated.status === 'RINGING' &&
            isOnlineRef.current &&
            !activeCallRef.current &&
            !incomingCallRef.current
          ) {
            setIncomingCall(updated);
            startAdminRingtone();
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'hotline_voicemails' },
        (payload) => setVoicemails((prev) => [payload.new, ...prev])
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'hotline_agents' },
        () => {
          // Refresh live Call Agent role & online agent count silently
          checkMyCallAgentStatus();
          const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
          supabase
            .from('hotline_agents')
            .select('*')
            .eq('is_online', true)
            .eq('is_call_agent', true)
            .gte('last_ping_at', twoMinsAgo)
            .then(({ data }) => data && setOnlineAgents(data));
        }
      )
      .subscribe();

    return () => {
      stopAdminRingtone();
      supabase.removeChannel(dbSub);
      cleanupActiveCall();
    };
  }, [agentName]);

  const cleanupActiveCall = () => {
    stopAdminRingtone();
    if (timerRef.current) clearInterval(timerRef.current);
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (rtcChannelRef.current) {
      supabase.removeChannel(rtcChannelRef.current);
      rtcChannelRef.current = null;
    }
    pendingIceRef.current = [];
  };

  // Promote next QUEUED call in this agent's personal queue to RINGING
  const promoteNextQueuedCall = async () => {
    const { data: nextQueued } = await supabase
      .from('hotline_calls')
      .select('*')
      .eq('assigned_agent', agentName)
      .eq('status', 'QUEUED')
      .order('started_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (nextQueued) {
      await supabase
        .from('hotline_calls')
        .update({ status: 'RINGING' })
        .eq('id', nextQueued.id);
    }
  };

  // --- 5. ANSWER CALL (BROADCASTS AGENT NAME TO CUSTOMER + LOGS TO STAFF VAULT) ---
  const handleAnswerCall = async (call) => {
    stopAdminRingtone();
    setIncomingCall(null);

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localStreamRef.current = stream;
    } catch (err) {
      alert('Microphone permission is required to answer Web Hotline calls!');
      return;
    }

    setActiveCall(call);
    setCallSeconds(0);

    await supabase
      .from('hotline_calls')
      .update({
        status: 'ACTIVE',
        answered_at: new Date().toISOString(),
        assigned_agent: agentName,
        handled_by: agentName,
        handled_by_role: agentRole
      })
      .eq('id', call.id);

    // Increment today's handled count for fair round-robin tracking
    const myAgentRow = onlineAgents.find((a) => a.agent_name === agentName);
    await supabase
      .from('hotline_agents')
      .update({ total_handled_today: (myAgentRow?.total_handled_today || 0) + 1 })
      .eq('agent_name', agentName);

    // Log to Owner's Staff Activity Vault (Background Non-Blocking)
    logStaffAction(
      'HOTLINE_CALL_ANSWERED',
      `Answered Hotline Call (${call.call_code}) from ${call.caller_name} [${call.ivr_choice}]`,
      { category: 'HOTLINE', callId: call.id, callerName: call.caller_name, ivr: call.ivr_choice },
      currentUser
    );

    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.ontrack = (event) => {
      if (remoteAudioRef.current && event.streams[0]) {
        remoteAudioRef.current.srcObject = event.streams[0];
        remoteAudioRef.current.play().catch(() => {});
      }
    };

    const rtcChannel = supabase.channel(`hotline-rtc-${call.id}`, {
      config: { broadcast: { self: false } }
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        rtcChannel.send({ type: 'broadcast', event: 'ice-admin', payload: { candidate: event.candidate } });
      }
    };

    rtcChannel
      .on('broadcast', { event: 'webrtc-offer' }, async ({ payload }) => {
        if (payload?.sdp && pcRef.current) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          for (const c of pendingIceRef.current) {
            try {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(c));
            } catch (e) {}
          }
          pendingIceRef.current = [];

          const answer = await pcRef.current.createAnswer();
          await pcRef.current.setLocalDescription(answer);
          rtcChannel.send({ type: 'broadcast', event: 'webrtc-answer', payload: { sdp: answer } });
        }
      })
      .on('broadcast', { event: 'ice-customer' }, async ({ payload }) => {
        if (payload?.candidate) {
          if (pcRef.current && pcRef.current.remoteDescription) {
            try {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate));
            } catch (e) {}
          } else {
            pendingIceRef.current.push(payload.candidate);
          }
        }
      })
      .on('broadcast', { event: 'call-ended' }, () => {
        handleEndCall(false);
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          // Send exact Agent Name & Role to Customer Screen!
          rtcChannel.send({
            type: 'broadcast',
            event: 'admin-ready',
            payload: { agentName, agentRole: `${agentRole} • Call Agent` }
          });
        }
      });

    rtcChannelRef.current = rtcChannel;
    timerRef.current = setInterval(() => setCallSeconds((prev) => prev + 1), 1000);
  };

  const handleDeclineCall = async (call) => {
    stopAdminRingtone();
    setIncomingCall(null);

    const tempChannel = supabase.channel(`hotline-rtc-${call.id}`);
    tempChannel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        tempChannel.send({ type: 'broadcast', event: 'call-declined', payload: {} });
        setTimeout(() => supabase.removeChannel(tempChannel), 500);
      }
    });

    await supabase
      .from('hotline_calls')
      .update({ status: 'MISSED', ended_at: new Date().toISOString() })
      .eq('id', call.id);

    promoteNextQueuedCall();
  };

  const handleEndCall = async (notifyCustomer = true) => {
    const finishedCall = activeCallRef.current;
    if (notifyCustomer && rtcChannelRef.current) {
      rtcChannelRef.current.send({ type: 'broadcast', event: 'call-ended', payload: {} });
    }
    if (finishedCall) {
      await supabase
        .from('hotline_calls')
        .update({
          status: 'ENDED',
          ended_at: new Date().toISOString(),
          duration_seconds: callSeconds
        })
        .eq('id', finishedCall.id);

      // Prompt Agent to log the Action Taken right after call ends
      openActionLogger('CALL', { ...finishedCall, duration_seconds: callSeconds });
    }
    cleanupActiveCall();
    setActiveCall(null);
    setTimeout(() => promoteNextQueuedCall(), 1500);
  };

  const toggleMute = () => {
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = isMuted));
      setIsMuted(!isMuted);
    }
  };

  // --- 6. ACTION TAKEN & RESOLUTION LOGGER (SYNCS WITH OWNER STAFF ACTIVITY VAULT) ---
  const openActionLogger = (type, record) => {
    setActionModalItem({ type, record });
    setActionTaken(record.action_taken || '');
    setResolutionStatus(record.resolution_status && record.resolution_status !== 'PENDING' ? record.resolution_status : 'RESOLVED');
    setActionNotes(record.notes || '');
  };

  const handleSaveAction = async (e) => {
    e.preventDefault();
    if (!actionModalItem) return;
    setSavingAction(true);

    try {
      const { type, record } = actionModalItem;
      if (type === 'CALL') {
        await supabase
          .from('hotline_calls')
          .update({
            action_taken: actionTaken.trim() || 'Assisted Customer',
            resolution_status: resolutionStatus,
            notes: actionNotes.trim(),
            handled_by: record.handled_by || agentName,
            handled_by_role: record.handled_by_role || agentRole
          })
          .eq('id', record.id);

        setCallsLog((prev) =>
          prev.map((c) =>
            c.id === record.id
              ? { ...c, action_taken: actionTaken.trim(), resolution_status: resolutionStatus, notes: actionNotes.trim(), handled_by: c.handled_by || agentName }
              : c
          )
        );

        logStaffAction(
          'HOTLINE_ACTION_LOGGED',
          `Logged Action [${resolutionStatus}] for Call ${record.call_code} (${record.caller_name}): "${actionTaken}"`,
          { category: 'HOTLINE', callId: record.id, actionTaken, resolutionStatus, notes: actionNotes },
          currentUser
        );
      } else {
        await supabase
          .from('hotline_voicemails')
          .update({
            is_read: true,
            handled_by: agentName,
            action_taken: actionTaken.trim() || 'Voicemail Resolved',
            resolution_status: resolutionStatus
          })
          .eq('id', record.id);

        setVoicemails((prev) =>
          prev.map((v) =>
            v.id === record.id
              ? { ...v, is_read: true, handled_by: agentName, action_taken: actionTaken.trim(), resolution_status: resolutionStatus }
              : v
          )
        );

        logStaffAction(
          'HOTLINE_VOICEMAIL_RESOLVED',
          `Resolved Voicemail from ${record.caller_name}: "${actionTaken}" [${resolutionStatus}]`,
          { category: 'HOTLINE', voicemailId: record.id, actionTaken, resolutionStatus },
          currentUser
        );
      }
      setActionModalItem(null);
    } catch (err) {
      alert('Failed to save call action: ' + err.message);
    } finally {
      setSavingAction(false);
    }
  };

  // --- 7. OWNER BACKUP REPORTS (CSV, JSON, & A4 PRINTABLE PDF REPORT) ---
  const exportOwnerCSVBackup = () => {
    const headers = [
      'Call Code', 'Date/Time', 'Source', 'Caller Name', 'Caller Phone', 'IVR Choice',
      'Status', 'Assigned Agent', 'Handled By', 'Agent Role', 'Duration (s)',
      'Resolution Status', 'Action Taken', 'Notes'
    ];
    const rows = callsLog.map((c) => [
      c.call_code,
      new Date(c.started_at).toLocaleString(),
      c.source,
      `"${String(c.caller_name || '').replace(/"/g, '""')}"`,
      `"${String(c.caller_phone || '').replace(/"/g, '""')}"`,
      c.ivr_choice,
      c.status,
      c.assigned_agent || '',
      c.handled_by || '',
      c.handled_by_role || '',
      c.duration_seconds || 0,
      c.resolution_status || 'PENDING',
      `"${String(c.action_taken || '').replace(/"/g, '""')}"`,
      `"${String(c.notes || '').replace(/"/g, '""')}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.href = encodeURI(csvContent);
    link.download = `Alexandria_Hotline_Backup_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
  };

  const exportOwnerJSONBackup = () => {
    const backupBundle = {
      exported_at: new Date().toISOString(),
      exported_by: agentName,
      summary: {
        total_calls: callsLog.length,
        total_voicemails: voicemails.length,
        answered_calls: callsLog.filter((c) => c.status === 'ENDED' || c.status === 'ACTIVE').length,
        missed_calls: callsLog.filter((c) => c.status === 'MISSED' || c.status === 'VOICEMAIL_LEFT').length
      },
      hotline_calls: callsLog,
      hotline_voicemails: voicemails
    };
    const blob = new Blob([JSON.stringify(backupBundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Alexandria_Hotline_Full_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const printOwnerPDFReport = () => {
    const win = window.open('', '_blank');
    if (!win) return alert('Please allow popups to generate the A4 PDF Report.');
    const rowsHtml = callsLog
      .map(
        (c) => `
      <tr>
        <td>${new Date(c.started_at).toLocaleString()}</td>
        <td><b>${c.caller_name}</b><br/><small>${c.caller_phone || ''}</small></td>
        <td>${c.ivr_choice}</td>
        <td>${c.status}</td>
        <td>${c.handled_by || c.assigned_agent || '-'}</td>
        <td>${c.action_taken || '-'} <br/><small><i>${c.notes || ''}</i></small></td>
        <td><b>${c.resolution_status || 'PENDING'}</b></td>
      </tr>`
      )
      .join('');

    win.document.write(`
      <html>
        <head>
          <title>Alexandria Hotline Executive Backup Report</title>
          <style>
            body { font-family: system-ui, sans-serif; padding: 24px; color: #0f172a; }
            h1 { color: #1d4ed8; margin: 0 0 4px 0; }
            .meta { font-size: 12px; color: #64748b; margin-bottom: 18px; }
            .kpis { display: flex; gap: 16px; margin-bottom: 20px; }
            .kpi { flex: 1; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; background: #f8fafc; }
            table { width: 100%; border-collapse: collapse; font-size: 11px; }
            th, td { border: 1px solid #e2e8f0; padding: 8px; text-align: left; }
            th { background: #1e3a8a; color: white; }
            @media print { button { display: none; } }
          </style>
        </head>
        <body>
          <h1>Alexandria Bookshop — Hotline Audit & Backup Report</h1>
          <div class="meta">Generated on ${new Date().toLocaleString()} by ${agentName} (${agentRole})</div>
          <div class="kpis">
            <div class="kpi"><small>Total Calls</small><h2>${callsLog.length}</h2></div>
            <div class="kpi"><small>Answered</small><h2>${callsLog.filter((c) => c.status === 'ENDED' || c.status === 'ACTIVE').length}</h2></div>
            <div class="kpi"><small>Missed / Voicemail</small><h2>${callsLog.filter((c) => c.status === 'MISSED' || c.status === 'VOICEMAIL_LEFT').length}</h2></div>
            <div class="kpi"><small>Voicemails</small><h2>${voicemails.length}</h2></div>
          </div>
          <table>
            <thead>
              <tr><th>Time</th><th>Caller</th><th>IVR</th><th>Status</th><th>Agent</th><th>Action Taken & Notes</th><th>Resolution</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <script>window.onload = () => window.print();</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  // --- COMPUTED QUEUES ---
  const myAssignedOpenQueue = useMemo(() => {
    return callsLog.filter(
      (c) =>
        ['RINGING', 'QUEUED'].includes(c.status) &&
        (!c.assigned_agent || c.assigned_agent.toLowerCase() === agentName.toLowerCase())
    );
  }, [callsLog, agentName]);

  const allOpenQueue = useMemo(() => {
    return callsLog.filter((c) => ['RINGING', 'QUEUED', 'ACTIVE'].includes(c.status));
  }, [callsLog]);

  const agentStats = useMemo(() => {
    const map = {};
    callsLog.forEach((c) => {
      const name = c.handled_by || c.assigned_agent || 'Unassigned';
      if (!map[name]) map[name] = { name, total: 0, answered: 0, resolved: 0, missed: 0 };
      map[name].total += 1;
      if (c.status === 'ENDED' || c.status === 'ACTIVE') map[name].answered += 1;
      if (c.status === 'MISSED' || c.status === 'VOICEMAIL_LEFT') map[name].missed += 1;
      if (c.resolution_status === 'RESOLVED' || c.resolution_status === 'ORDER_CREATED') map[name].resolved += 1;
    });
    return Object.values(map).sort((a, b) => b.answered - a.answered);
  }, [callsLog]);

  const unreadVmCount = voicemails.filter((v) => !v.is_read).length;
  const formatSecs = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  if (!checkingRole && !isAuthorizedCallAgent && !isOwnerOrAdmin) {
    return (
      <div className="p-6 min-h-[70vh] flex items-center justify-center bg-slate-50">
        <div className="bg-white max-w-md w-full p-8 rounded-3xl shadow-sm border border-slate-200 text-center space-y-3">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center text-3xl">
            🎧
          </div>
          <h2 className="text-lg font-black text-slate-900">Call Agent Role Required</h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            Your account (<b>{agentName}</b> — {agentRole}) does not currently have the additional <b>Call Agent</b> role assigned. Please ask an <b>Admin</b> or <b>Owner</b> to enable it for you.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 bg-slate-50 min-h-screen text-slate-900 space-y-5">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* HEADER WITH ONLINE AGENT LOAD-BALANCER BADGE */}
      <div className="bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 rounded-3xl p-5 sm:p-6 text-white shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-white/20 text-[10px] font-extrabold uppercase tracking-wider">
              Fair Queue Auto-Distributor Active
            </span>
            <span className="px-3 py-1 rounded-full bg-emerald-400/25 border border-emerald-300/40 text-emerald-100 text-[10px] font-extrabold">
              👥 {onlineAgents.length} Online Agents Sharing Queue
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black mt-2">Alexandria Live Hotline & Queue Center</h1>
          <p className="text-xs text-blue-100 mt-0.5">
            Logged in as <b>{agentName}</b> ({agentRole}) — Incoming calls are distributed equally among online staff.
          </p>
        </div>

        {isAuthorizedCallAgent ? (
          <button
            type="button"
            onClick={() => setIsReceptionOnline(!isReceptionOnline)}
            className={`px-4 py-2.5 rounded-2xl font-extrabold text-xs shadow-md transition self-start lg:self-center ${
              isReceptionOnline ? 'bg-emerald-500 hover:bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
            }`}
          >
            {isReceptionOnline ? '🟢 Agent Online (Receiving Fair Queue)' : '🔴 Agent DND (Paused from Queue)'}
          </button>
        ) : isOwnerOrAdmin ? (
          <span className="px-4 py-2.5 rounded-2xl bg-amber-400/20 border border-amber-300/40 text-amber-100 font-extrabold text-xs self-start lg:self-center">
            👁️ Supervisor Mode (Assign yourself &quot;Call Agent&quot; to answer calls)
          </span>
        ) : null}
      </div>

      {/* INCOMING LIVE CALL POPUP */}
      {incomingCall && (
        <div className="bg-emerald-600 text-white p-5 rounded-3xl shadow-xl border-4 border-emerald-300 flex flex-col sm:flex-row items-center justify-between gap-4 animate-pulse">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center text-3xl">📞</div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest bg-white/20 px-2.5 py-0.5 rounded-full">
                Assigned To You • {incomingCall.ivr_choice}
              </span>
              <h2 className="text-lg font-black mt-1">{incomingCall.caller_name}</h2>
              <p className="text-xs text-emerald-100 font-semibold">{incomingCall.caller_phone || 'Web Audio Call'}</p>
            </div>
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleAnswerCall(incomingCall)}
              className="flex-1 sm:flex-none px-6 py-3 rounded-2xl bg-white text-emerald-700 font-black text-xs shadow-md hover:bg-emerald-50"
            >
              ✅ Answer as {agentName}
            </button>
            <button
              type="button"
              onClick={() => handleDeclineCall(incomingCall)}
              className="flex-1 sm:flex-none px-5 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs shadow-md"
            >
              🎙️ Voicemail
            </button>
          </div>
        </div>
      )}

      {livePhoneCall && (
        <div className={`p-5 rounded-3xl shadow-xl border-4 flex flex-col sm:flex-row items-center justify-between gap-4 text-white ${
          livePhoneCall.status === 'RINGING'
            ? 'bg-gradient-to-r from-indigo-700 via-blue-700 to-indigo-800 border-blue-300 animate-pulse'
            : livePhoneCall.status === 'ACTIVE'
            ? 'bg-emerald-700 border-emerald-300'
            : 'bg-amber-600 border-amber-300'
        }`}>
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center text-3xl shrink-0">
              📱
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest bg-white/20 px-2.5 py-0.5 rounded-full">
                {livePhoneCall.status === 'RINGING'
                  ? '🔔 Incoming Desk Phone Call (Caller ID)'
                  : livePhoneCall.status === 'ACTIVE'
                  ? '🟢 Desk Phone Call Active'
                  : `⚠️ Desk Phone Call ${livePhoneCall.status}`}
              </span>
              <h2 className="text-lg font-black mt-1">
                {livePhoneCall.caller_name} — <span className="font-mono">{livePhoneCall.caller_phone}</span>
              </h2>
              <p className="text-xs text-blue-100 font-semibold">
                {phoneCallerHistoryCount > 0
                  ? `⭐ Returning Caller (${phoneCallerHistoryCount} previous hotline calls)`
                  : '🆕 First-time Caller on Alexandria Phone Line'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => openActionLogger('CALL', livePhoneCall)}
              className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-white text-blue-800 font-black text-xs shadow-sm"
            >
              📝 Log Action
            </button>
            <button
              type="button"
              onClick={() => setLivePhoneCall(null)}
              className="px-3.5 py-2.5 rounded-xl bg-white/20 hover:bg-white/30 text-white font-bold text-xs"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ACTIVE CALL CONTROL BAR */}
      {activeCall && (
        <div className="bg-slate-900 text-white p-5 rounded-3xl shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4 border border-blue-500/40">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center text-2xl">🎧</div>
            <div>
              <span className="text-[10px] font-extrabold text-emerald-400 uppercase">
                🟢 Live Call • Customer sees: "{agentName}"
              </span>
              <h3 className="text-base font-black">{activeCall.caller_name} ({activeCall.ivr_choice})</h3>
              <p className="text-xs text-slate-400 font-mono">{formatSecs(callSeconds)}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleMute}
              className={`px-4 py-2.5 rounded-xl font-bold text-xs ${isMuted ? 'bg-amber-500 text-white' : 'bg-slate-800 text-slate-200'}`}
            >
              {isMuted ? '🔇 Unmute' : '🎤 Mute'}
            </button>
            <button
              type="button"
              onClick={() => handleEndCall(true)}
              className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs"
            >
              📵 End Call & Log Action
            </button>
          </div>
        </div>
      )}

      {/* NAVIGATION TABS */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        {isAuthorizedCallAgent && (
          <button
            type="button"
            onClick={() => setActiveTab('MY_QUEUE')}
            className={`px-4 py-2.5 rounded-2xl text-xs font-extrabold whitespace-nowrap transition ${
              activeTab === 'MY_QUEUE' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200'
            }`}
          >
            📥 My Call Queue ({myAssignedOpenQueue.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('VOICEMAILS')}
          className={`px-4 py-2.5 rounded-2xl text-xs font-extrabold whitespace-nowrap transition ${
            activeTab === 'VOICEMAILS' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          🎙️ Voice Box ({unreadVmCount} New)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ALL_RECORDS')}
          className={`px-4 py-2.5 rounded-2xl text-xs font-extrabold whitespace-nowrap transition ${
            activeTab === 'ALL_RECORDS' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          📋 Call Records & Actions ({callsLog.length})
        </button>
        {isOwnerOrAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('MANAGE_AGENTS')}
            className={`px-4 py-2.5 rounded-2xl text-xs font-extrabold whitespace-nowrap transition ${
              activeTab === 'MANAGE_AGENTS'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-blue-50 text-blue-700 border border-blue-200'
            }`}
          >
            🛡️ Manage Call Agents
          </button>
        )}
        {isOwnerOrAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('PHONE_BRIDGE')}
            className={`px-4 py-2.5 rounded-2xl text-xs font-extrabold whitespace-nowrap transition ${
              activeTab === 'PHONE_BRIDGE'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
            }`}
          >
            📱 Phone Bridge
          </button>
        )}
        {isOwnerOrAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('OWNER_BACKUP')}
            className={`px-4 py-2.5 rounded-2xl text-xs font-extrabold whitespace-nowrap transition ${
              activeTab === 'OWNER_BACKUP'
                ? 'bg-gradient-to-r from-blue-700 to-indigo-700 text-white shadow-sm'
                : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
            }`}
          >
            📦 Owner Backup Reports & Live Monitor
          </button>
        )}
      </div>

      {/* TAB 1: MY FAIRLY ASSIGNED CALL QUEUE */}
      {activeTab === 'MY_QUEUE' && isAuthorizedCallAgent && (
        <div className="space-y-3">
          {myAssignedOpenQueue.map((call, idx) => (
            <div
              key={call.id}
              className="bg-white p-4 rounded-2xl border border-blue-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-700 font-black flex items-center justify-center text-sm shrink-0">
                  #{idx + 1}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                      call.status === 'RINGING' ? 'bg-emerald-100 text-emerald-700' : 'bg-indigo-100 text-indigo-700'
                    }`}>
                      {call.status}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400">{call.ivr_choice}</span>
                  </div>
                  <h4 className="font-extrabold text-sm text-slate-900 mt-0.5">
                    {call.caller_name} <span className="text-xs font-semibold text-slate-500">({call.caller_phone})</span>
                  </h4>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(activeCall)}
                  onClick={() => handleAnswerCall(call)}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-xs shadow-xs"
                >
                  📞 Answer Now
                </button>
                <button
                  type="button"
                  onClick={() => handleDeclineCall(call)}
                  className="px-3.5 py-2.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs"
                >
                  Send to VM
                </button>
              </div>
            </div>
          ))}
          {!loading && myAssignedOpenQueue.length === 0 && (
            <div className="bg-white p-10 rounded-2xl border border-slate-100 text-center space-y-2">
              <p className="text-2xl">🎧</p>
              <p className="text-xs font-extrabold text-slate-700">Your personal queue is clear!</p>
              <p className="text-[11px] text-slate-400">
                When calls arrive, our fair load-balancer automatically splits them evenly across all {onlineAgents.length || 1} online agents.
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: VOICEMAILS INBOX */}
      {activeTab === 'VOICEMAILS' && (
        <div className="space-y-3">
          {voicemails.map((vm) => (
            <div
              key={vm.id}
              className={`bg-white p-4 rounded-2xl border shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                vm.is_read ? 'border-slate-100' : 'border-blue-300 bg-blue-50/20'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  {!vm.is_read && <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-extrabold">NEW</span>}
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    vm.resolution_status === 'RESOLVED' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
                  }`}>
                    {vm.resolution_status || 'PENDING'}
                  </span>
                  <span className="text-[11px] font-bold text-slate-400">{new Date(vm.created_at).toLocaleString()}</span>
                </div>
                <h4 className="font-extrabold text-sm text-slate-900">
                  {vm.caller_name} <span className="text-xs font-semibold text-slate-500">({vm.caller_phone})</span>
                </h4>
                <p className="text-xs text-slate-600">Topic: {vm.ivr_topic}</p>
                {vm.action_taken && (
                  <p className="text-[11px] text-emerald-700 font-bold">
                    ✅ Action ({vm.handled_by}): {vm.action_taken}
                  </p>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <audio controls src={vm.audio_url} className="h-10 max-w-full sm:w-60" />
                <button
                  type="button"
                  onClick={() => openActionLogger('VOICEMAIL', vm)}
                  className="px-3.5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs whitespace-nowrap"
                >
                  📝 Log Action
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: FULL CALL RECORDS & ACTIONS TAKEN */}
      {activeTab === 'ALL_RECORDS' && (
        <div className="bg-white rounded-2xl shadow-xs border border-slate-100 overflow-hidden">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-extrabold text-slate-500 uppercase whitespace-nowrap">
                  <th className="p-3.5">Time</th>
                  <th className="p-3.5">Caller</th>
                  <th className="p-3.5">Assigned / Handled By</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5">Action Taken & Resolution</th>
                  <th className="p-3.5 text-right">Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {callsLog.map((c) => (
                  <tr key={c.id} className="hover:bg-blue-50/30">
                    <td className="p-3.5 text-slate-500 whitespace-nowrap">
                      <p>{new Date(c.started_at).toLocaleDateString()}</p>
                      <p className="text-[10px]">{new Date(c.started_at).toLocaleTimeString()}</p>
                    </td>
                    <td className="p-3.5">
                      <p className="font-bold text-slate-900">{c.caller_name}</p>
                      <p className="text-[11px] text-slate-500">{c.caller_phone} • {c.ivr_choice}</p>
                    </td>
                    <td className="p-3.5">
                      <p className="font-extrabold text-blue-700">{c.handled_by || c.assigned_agent || 'Unassigned'}</p>
                      <p className="text-[10px] text-slate-400 font-mono">{formatSecs(c.duration_seconds || 0)}</p>
                    </td>
                    <td className="p-3.5">
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${
                        c.status === 'MISSED' ? 'bg-red-100 text-red-700' :
                        c.status === 'VOICEMAIL_LEFT' ? 'bg-amber-100 text-amber-800' :
                        c.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-700' :
                        'bg-slate-100 text-slate-700'
                      }`}>
                        {c.status}
                      </span>
                    </td>
                    <td className="p-3.5 max-w-xs">
                      <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-extrabold mb-1 ${
                        c.resolution_status === 'RESOLVED' || c.resolution_status === 'ORDER_CREATED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}>
                        {c.resolution_status || 'PENDING'}
                      </span>
                      <p className="font-bold text-slate-800">{c.action_taken || 'No action logged yet'}</p>
                      {c.notes && <p className="text-[10px] text-slate-500 truncate">{c.notes}</p>}
                    </td>
                    <td className="p-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => openActionLogger('CALL', c)}
                        className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-extrabold text-[11px]"
                      >
                        📝 Action
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: OWNER BACKUP REPORTS & LIVE MULTI-AGENT LOAD MONITOR */}
      {activeTab === 'OWNER_BACKUP' && isOwnerOrAdmin && (
        <div className="space-y-5">
          {/* Backup Download Center */}
          <div className="bg-white p-5 rounded-3xl border border-indigo-100 shadow-xs space-y-4">
            <div>
              <h2 className="text-base font-black text-slate-900">📦 Owner Hotline Backup & Audit Reports</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Export complete call records, agent resolutions, and voicemail archives for offline backup. All hotline actions are also synced to the Staff Activity Vault.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={exportOwnerCSVBackup}
                className="py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-sm transition"
              >
                📊 Download Excel / CSV Backup
              </button>
              <button
                type="button"
                onClick={exportOwnerJSONBackup}
                className="py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs shadow-sm transition"
              >
                💾 Download Full JSON Backup
              </button>
              <button
                type="button"
                onClick={printOwnerPDFReport}
                className="py-3.5 px-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-extrabold text-xs shadow-sm transition"
              >
                🖨️ Print / Save A4 PDF Report
              </button>
            </div>
          </div>

          {/* Agent Performance Leaderboard & Fair Distribution Monitor */}
          <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-xs">
            <h3 className="text-sm font-black text-slate-900 mb-3">
              🏆 Live Agent Call Distribution & Performance ({allOpenQueue.length} Live Queue Calls)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {agentStats.map((st) => (
                <div key={st.name} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-slate-900 text-sm">{st.name}</span>
                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                      {st.total} Assigned
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-bold pt-1">
                    <span className="text-emerald-600">✅ {st.answered} Answered</span>
                    <span className="text-indigo-600">📝 {st.resolved} Resolved</span>
                    <span className="text-red-500">❌ {st.missed} Missed</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'PHONE_BRIDGE' && isOwnerOrAdmin && (
        <AndroidPhoneBridgeSetup currentUser={currentUser} />
      )}

      {/* TAB 5: MANAGE CALL AGENTS (ADMINS & OWNERS ONLY) */}
      {activeTab === 'MANAGE_AGENTS' && isOwnerOrAdmin && (
        <CallAgentRoleManager
          currentUser={currentUser}
          onRolesChanged={() => {
            checkMyCallAgentStatus();
            fetchHotlineData();
          }}
        />
      )}

      {/* POST-CALL ACTION & RESOLUTION MODAL */}
      {actionModalItem && (
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div>
                <span className="text-[10px] font-extrabold uppercase text-blue-600">Syncs to Owner Staff Vault</span>
                <h3 className="text-base font-black text-slate-900">
                  Log Action Taken — {actionModalItem.record.caller_name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActionModalItem(null)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveAction} className="space-y-4 text-xs">
              <div>
                <label className="block font-extrabold text-slate-700 mb-1.5">Quick Action Presets</label>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_ACTIONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setActionTaken(preset)}
                      className={`px-2.5 py-1.5 rounded-xl font-bold text-[11px] border transition ${
                        actionTaken === preset
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-extrabold text-slate-700 mb-1">Action Taken *</label>
                <input
                  type="text"
                  required
                  placeholder="Describe what action you took for this customer..."
                  value={actionTaken}
                  onChange={(e) => setActionTaken(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-semibold focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block font-extrabold text-slate-700 mb-1">Resolution Status</label>
                <select
                  value={resolutionStatus}
                  onChange={(e) => setResolutionStatus(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                >
                  <option value="RESOLVED">✅ Resolved</option>
                  <option value="ORDER_CREATED">🛒 Order Created</option>
                  <option value="FOLLOW_UP">🔁 Follow-Up Needed</option>
                  <option value="PENDING">⏳ Pending</option>
                </select>
              </div>

              {actionModalItem.type === 'CALL' && (
                <div>
                  <label className="block font-extrabold text-slate-700 mb-1">Internal Notes (Optional)</label>
                  <textarea
                    rows="2"
                    placeholder="Order ID, book title requested, or callback details..."
                    value={actionNotes}
                    onChange={(e) => setActionNotes(e.target.value)}
                    className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setActionModalItem(null)}
                  className="flex-1 py-3 bg-slate-100 text-slate-700 font-bold rounded-xl"
                >
                  Skip
                </button>
                <button
                  type="submit"
                  disabled={savingAction}
                  className="flex-1 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-extrabold rounded-xl shadow-md"
                >
                  {savingAction ? 'Saving...' : '💾 Save & Sync to Vault'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
