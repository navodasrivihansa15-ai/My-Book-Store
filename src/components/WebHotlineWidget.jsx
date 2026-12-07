import React, { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../supabaseClient'; // Adjust path if needed

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

const IVR_OPTIONS = [
  { key: '1', id: '1_ORDERS', label: 'පොත් ඇණවුම් / Book Orders', sub: 'Press 1 — New orders & stock inquiries' },
  { key: '2', id: '2_TRACKING', label: 'ඇණවුම් විස්තර / Order Status', sub: 'Press 2 — Delivery & tracking support' },
  { key: '3', id: '3_LIVE_AGENT', label: 'නියෝජිතයෙකු අමතන්න / Talk to Agent', sub: 'Press 3 — Speak directly with Alexandria' }
];

export default function WebHotlineWidget({ currentUser }) {
  const location = useLocation();

  // Hide widget completely on Admin, POS, and Scanner pages to prevent any interference
  const isHiddenRoute =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/pos') ||
    location.pathname.startsWith('/scanner');

  const [isOpen, setIsOpen] = useState(false);
  // Stages: 'IDLE' | 'IVR' | 'RINGING' | 'ACTIVE' | 'VOICEMAIL' | 'DONE'
  const [stage, setStage] = useState('IDLE');
  const [callerName, setCallerName] = useState('');
  const [callerPhone, setCallerPhone] = useState('');
  const [selectedIvr, setSelectedIvr] = useState(null);
  const [ringCountdown, setRingCountdown] = useState(20);
  const [callDuration, setCallDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  // Voicemail recording states
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [uploadingVm, setUploadingVm] = useState(false);

  // Refs for WebRTC, Audio, Timers, and MediaRecorder
  const callIdRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const channelRef = useRef(null);
  const pendingIceRef = useRef([]);
  const ringTimerRef = useRef(null);
  const durationTimerRef = useRef(null);
  const ringToneRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordTimerRef = useRef(null);

  useEffect(() => {
    if (currentUser) {
      setCallerName(currentUser.full_name || currentUser.username || '');
      setCallerPhone(currentUser.phone || '');
    }
  }, [currentUser]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      cleanupCallResources();
    };
  }, []);

  // --- Audio & Voice Helpers ---
  const playBeep = (freq = 660, duration = 0.12) => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration);
      setTimeout(() => ctx.close(), 300);
    } catch (e) {}
  };

  const startRingbackTone = () => {
    stopRingbackTone();
    const triggerPulse = () => {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 440;
        gain.gain.value = 0.05;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.8);
        setTimeout(() => ctx.close(), 1000);
      } catch (e) {}
    };
    triggerPulse();
    ringToneRef.current = setInterval(triggerPulse, 3000);
  };

  const stopRingbackTone = () => {
    if (ringToneRef.current) {
      clearInterval(ringToneRef.current);
      ringToneRef.current = null;
    }
  };

  const speakIVR = (text) => {
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 0.98;
      utter.pitch = 1;
      window.speechSynthesis.speak(utter);
    } catch (e) {}
  };

  const stopSpeech = () => {
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch (e) {}
  };

  const cleanupCallResources = () => {
    stopSpeech();
    stopRingbackTone();
    if (ringTimerRef.current) clearInterval(ringTimerRef.current);
    if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    if (recordTimerRef.current) clearInterval(recordTimerRef.current);

    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    pendingIceRef.current = [];
  };

  // Step A: Open Hotline & Play IVR Greeting
  const handleStartHotline = () => {
    setIsOpen(true);
    if (stage === 'IDLE' || stage === 'DONE') {
      setStage('IVR');
      setStatusMessage('');
      speakIVR(
        'Welcome to Alexandria Bookshop Hotline. Press 1 for Book Orders, Press 2 for Order Tracking, or Press 3 to speak with an agent.'
      );
    }
  };

  // Step B: Customer selects IVR option (1, 2, or 3) -> Start Ringing Admin
  const handleSelectIvrOption = async (option) => {
    playBeep(780, 0.12);
    stopSpeech();
    setSelectedIvr(option);

    // Request microphone access immediately while user gesture is active
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localStreamRef.current = stream;
    } catch (err) {
      setStatusMessage('Microphone permission is required for Web Hotline calls.');
      return;
    }

    setStage('RINGING');
    setRingCountdown(20);
    setStatusMessage('Connecting to Alexandria Reception...');
    startRingbackTone();

    const callCode = `WEB-${Math.floor(100000 + Math.random() * 900000)}`;

    // 1. Insert RINGING record into hotline_calls
    const { data: callRow, error } = await supabase
      .from('hotline_calls')
      .insert([{
        call_code: callCode,
        source: 'WEB_WEBRTC',
        caller_name: callerName.trim() || 'Guest Reader',
        caller_phone: callerPhone.trim() || 'Web Caller',
        caller_email: currentUser?.email || null,
        ivr_choice: option.id,
        status: 'RINGING'
      }])
      .select()
      .single();

    if (error || !callRow) {
      cleanupCallResources();
      setStage('IVR');
      setStatusMessage('Unable to connect right now. Please try leaving a voicemail.');
      return;
    }

    callIdRef.current = callRow.id;

    // 2. Setup Supabase Realtime Broadcast Channel for WebRTC Signaling
    const rtcChannel = supabase.channel(`hotline-rtc-${callRow.id}`, {
      config: { broadcast: { self: false } }
    });

    rtcChannel
      .on('broadcast', { event: 'admin-ready' }, async () => {
        // Admin clicked Answer! Create WebRTC Offer
        stopRingbackTone();
        if (ringTimerRef.current) clearInterval(ringTimerRef.current);
        await initiateWebRTCOffer(rtcChannel);
      })
      .on('broadcast', { event: 'webrtc-answer' }, async ({ payload }) => {
        if (pcRef.current && payload?.sdp) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          // Flush queued ICE candidates
          for (const candidate of pendingIceRef.current) {
            try {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate));
            } catch (e) {}
          }
          pendingIceRef.current = [];
        }
      })
      .on('broadcast', { event: 'ice-admin' }, async ({ payload }) => {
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
        handleEndActiveCall(false);
      })
      .on('broadcast', { event: 'call-declined' }, () => {
        triggerAutoVoicemail('Our team is busy right now. Please leave a voice message!');
      })
      .subscribe();

    channelRef.current = rtcChannel;

    // 3. Start 20-Second Auto-Voicemail Countdown
    let secondsLeft = 20;
    ringTimerRef.current = setInterval(() => {
      secondsLeft -= 1;
      setRingCountdown(secondsLeft);
      if (secondsLeft <= 0) {
        clearInterval(ringTimerRef.current);
        triggerAutoVoicemail('දැන් අපි කාර්යබහුලයි. කරුණාකර ඔබේ හඬ පණිවිඩය පටිගත කරන්න.');
      }
    }, 1000);
  };

  // Step C: Establish Peer-to-Peer WebRTC Audio
  const initiateWebRTCOffer = async (rtcChannel) => {
    try {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current);
        });
      }

      pc.ontrack = (event) => {
        if (remoteAudioRef.current && event.streams[0]) {
          remoteAudioRef.current.srcObject = event.streams[0];
          remoteAudioRef.current.play().catch(() => {});
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          rtcChannel.send({
            type: 'broadcast',
            event: 'ice-customer',
            payload: { candidate: event.candidate }
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      rtcChannel.send({
        type: 'broadcast',
        event: 'webrtc-offer',
        payload: { sdp: offer }
      });

      setStage('ACTIVE');
      setCallDuration(0);
      durationTimerRef.current = setInterval(() => {
        setCallDuration((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      console.error('WebRTC Offer Error:', err);
      triggerAutoVoicemail('Connection interrupted. Please leave a quick voicemail instead.');
    }
  };

  // Step D: Switch to Auto Voicemail after 20s No Answer or Direct Click
  const triggerAutoVoicemail = async (message) => {
    stopRingbackTone();
    if (ringTimerRef.current) clearInterval(ringTimerRef.current);
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }

    // Mark call as MISSED in database
    if (callIdRef.current) {
      await supabase
        .from('hotline_calls')
        .update({ status: 'MISSED', ended_at: new Date().toISOString() })
        .eq('id', callIdRef.current);
    }

    setStage('VOICEMAIL');
    setStatusMessage(message || 'දැන් අපි කාර්යබහුලයි. ඔබේ පණිවිඩය පටිගත කරන්න.');
    speakIVR('We are currently busy. Please record your voice message after the beep.');
    setTimeout(() => playBeep(880, 0.25), 600);
  };

  // Step E: Voicemail Recording & Upload to Supabase Storage
  const startVoicemailRecording = async () => {
    stopSpeech();
    try {
      let stream = localStreamRef.current;
      if (!stream || !stream.active) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        localStreamRef.current = stream;
      }

      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const finalMime = recorder.mimeType || 'audio/webm';
        const ext = finalMime.includes('mp4') ? 'm4a' : 'webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: finalMime });
        await uploadVoicemailBlob(audioBlob, ext);
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setRecordSeconds(0);

      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((prev) => {
          if (prev >= 59) {
            stopVoicemailRecording();
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      setStatusMessage('Please allow microphone access to record a voicemail.');
    }
  };

  const stopVoicemailRecording = () => {
    if (recordTimerRef.current) clearInterval(recordTimerRef.current);
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const uploadVoicemailBlob = async (blob, ext) => {
    setUploadingVm(true);
    try {
      const fileName = `vm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('hotline-voicemails')
        .upload(fileName, blob, { contentType: blob.type });

      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from('hotline-voicemails')
        .getPublicUrl(fileName);

      await supabase.from('hotline_voicemails').insert([{
        call_id: callIdRef.current,
        source: 'WEB_WEBRTC',
        caller_name: callerName.trim() || 'Guest Reader',
        caller_phone: callerPhone.trim() || 'Web Caller',
        ivr_topic: selectedIvr?.label || 'Direct Voicemail',
        audio_url: urlData.publicUrl,
        duration_seconds: recordSeconds || 1,
        is_read: false
      }]);

      if (callIdRef.current) {
        await supabase
          .from('hotline_calls')
          .update({ status: 'VOICEMAIL_LEFT' })
          .eq('id', callIdRef.current);
      }

      cleanupCallResources();
      setStage('DONE');
    } catch (err) {
      console.error('Voicemail upload error:', err);
      setStatusMessage('Failed to send voicemail. Please try again.');
    } finally {
      setUploadingVm(false);
    }
  };

  const handleEndActiveCall = async (notifyAdmin = true) => {
    if (notifyAdmin && channelRef.current) {
      channelRef.current.send({ type: 'broadcast', event: 'call-ended', payload: {} });
    }
    if (callIdRef.current) {
      await supabase
        .from('hotline_calls')
        .update({
          status: stage === 'RINGING' ? 'MISSED' : 'ENDED',
          ended_at: new Date().toISOString(),
          duration_seconds: callDuration
        })
        .eq('id', callIdRef.current);
    }
    cleanupCallResources();
    setStage('IDLE');
    setIsOpen(false);
  };

  const toggleMute = () => {
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = isMuted;
      });
      setIsMuted(!isMuted);
    }
  };

  const formatSecs = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  if (isHiddenRoute) return null;

  return (
    <>
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* FLOATING CALL HOTLINE BUTTON (PWA-Safe Position) */}
      {!isOpen && (
        <button
          type="button"
          onClick={handleStartHotline}
          className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-40 flex items-center gap-2.5 px-4 py-3 rounded-full bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 hover:from-blue-800 hover:to-indigo-800 text-white font-extrabold text-xs sm:text-sm shadow-xl active:scale-95 transition-all border-2 border-white/20"
        >
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-400"></span>
          </span>
          <span>📞 Call Hotline</span>
        </button>
      )}

      {/* WEB HOTLINE DIALOG MODAL */}
      {isOpen && (
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden border border-slate-100 animate-in fade-in slide-in-from-bottom-4 duration-200">

            {/* HEADER */}
            <div className="bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 p-5 text-white flex items-center justify-between">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-widest bg-white/20 px-2.5 py-0.5 rounded-full">
                  Free Online Voice Hotline
                </span>
                <h3 className="text-lg font-black mt-1">Alexandria Support</h3>
              </div>
              <button
                type="button"
                onClick={() => handleEndActiveCall(true)}
                className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center font-bold text-sm"
              >
                ✕
              </button>
            </div>

            {/* BODY */}
            <div className="p-5 space-y-4">
              {statusMessage && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-100 text-blue-800 text-xs font-bold text-center">
                  {statusMessage}
                </div>
              )}

              {/* STAGE 1: IVR MENU */}
              {stage === 'IVR' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      placeholder="Your Name"
                      value={callerName}
                      onChange={(e) => setCallerName(e.target.value)}
                      className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-blue-500"
                    />
                    <input
                      type="tel"
                      placeholder="Phone (Optional)"
                      value={callerPhone}
                      onChange={(e) => setCallerPhone(e.target.value)}
                      className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <p className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider pt-1">
                    🔊 Select IVR Option to Dial:
                  </p>

                  <div className="space-y-2">
                    {IVR_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleSelectIvrOption(opt)}
                        className="w-full flex items-center gap-3 p-3.5 rounded-2xl border border-slate-200 hover:border-blue-500 hover:bg-blue-50/50 active:scale-[0.98] transition text-left"
                      >
                        <span className="w-9 h-9 rounded-xl bg-blue-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
                          {opt.key}
                        </span>
                        <div>
                          <p className="text-xs font-extrabold text-slate-900">{opt.label}</p>
                          <p className="text-[10px] text-slate-500 font-medium">{opt.sub}</p>
                        </div>
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => triggerAutoVoicemail('Record a quick voice message for our team!')}
                    className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition"
                  >
                    🎙️ Skip Call & Leave a Voice Message
                  </button>
                </div>
              )}

              {/* STAGE 2: RINGING (20s Countdown) */}
              {stage === 'RINGING' && (
                <div className="py-6 text-center space-y-4">
                  <div className="w-20 h-20 mx-auto rounded-full bg-blue-100 flex items-center justify-center text-3xl animate-pulse border-4 border-blue-200">
                    📞
                  </div>
                  <div>
                    <h4 className="text-base font-black text-slate-900">Calling Alexandria Reception...</h4>
                    <p className="text-xs text-slate-500 font-semibold mt-1">
                      Topic: {selectedIvr?.label}
                    </p>
                    <p className="text-[11px] text-blue-600 font-extrabold mt-2">
                      Auto-Voicemail in {ringCountdown}s if busy
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEndActiveCall(true)}
                    className="px-6 py-3 bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs rounded-2xl shadow-md active:scale-95 transition"
                  >
                    Cancel Call
                  </button>
                </div>
              )}

              {/* STAGE 3: ACTIVE LIVE WEBRTC CALL */}
              {stage === 'ACTIVE' && (
                <div className="py-5 text-center space-y-5">
                  <div className="w-20 h-20 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-3xl border-4 border-emerald-200 shadow-inner">
                    🎙️
                  </div>
                  <div>
                    <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold uppercase">
                      🟢 Connected Live
                    </span>
                    <h4 className="text-2xl font-black text-slate-900 mt-2 font-mono">
                      {formatSecs(callDuration)}
                    </h4>
                  </div>

                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={toggleMute}
                      className={`px-5 py-3 rounded-2xl font-extrabold text-xs transition ${
                        isMuted ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                      }`}
                    >
                      {isMuted ? '🔇 Unmute' : '🎤 Mute'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEndActiveCall(true)}
                      className="px-6 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs shadow-md transition"
                    >
                      📵 End Call
                    </button>
                  </div>
                </div>
              )}

              {/* STAGE 4: AUTO VOICEMAIL RECORDER */}
              {stage === 'VOICEMAIL' && (
                <div className="py-4 text-center space-y-4">
                  <div className={`w-20 h-20 mx-auto rounded-full flex items-center justify-center text-3xl border-4 transition ${
                    isRecording ? 'bg-red-100 border-red-300 animate-pulse' : 'bg-indigo-50 border-indigo-200'
                  }`}>
                    🎙️
                  </div>

                  <div>
                    <h4 className="text-base font-black text-slate-900">Alexandria Voice Box</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Leave your book request or order question (Max 60s).
                    </p>
                    {isRecording && (
                      <p className="text-lg font-black text-red-600 font-mono mt-2">
                        ● REC {formatSecs(recordSeconds)}
                      </p>
                    )}
                  </div>

                  {uploadingVm ? (
                    <p className="text-xs font-extrabold text-blue-600 animate-pulse">
                      Sending your voice message...
                    </p>
                  ) : !isRecording ? (
                    <button
                      type="button"
                      onClick={startVoicemailRecording}
                      className="w-full py-3 rounded-2xl bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 text-white font-extrabold text-xs shadow-md active:scale-95 transition"
                    >
                      🔴 Start Recording
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopVoicemailRecording}
                      className="w-full py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs shadow-md active:scale-95 transition"
                    >
                      ⏹️ Stop & Send Voicemail
                    </button>
                  )}
                </div>
              )}

              {/* STAGE 5: DONE */}
              {stage === 'DONE' && (
                <div className="py-6 text-center space-y-4">
                  <div className="w-20 h-20 mx-auto rounded-full bg-emerald-100 flex items-center justify-center text-3xl border-4 border-emerald-200">
                    ✅
                  </div>
                  <div>
                    <h4 className="text-base font-black text-slate-900">Voicemail Sent!</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      ස්තූතියි! අපි ඉක්මනින් ඔබව සම්බන්ධ කරගන්නෙමු.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setStage('IDLE'); setIsOpen(false); setStatusMessage(''); }}
                    className="px-6 py-3 rounded-2xl bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 text-white font-extrabold text-xs shadow-md active:scale-95 transition"
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
