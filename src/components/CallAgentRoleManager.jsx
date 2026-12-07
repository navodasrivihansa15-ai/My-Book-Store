import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient'; // Adjust path if needed
import { logStaffAction } from '../utils/staffActivityTracker'; // Adjust path if needed

const ELIGIBLE_ROLES = ['STAFF', 'ADMIN', 'SUPER_ADMIN', 'OWNER', 'CASHIER'];

export default function CallAgentRoleManager({ currentUser, onRolesChanged }) {
  const actorName = String(currentUser?.full_name || currentUser?.username || 'Admin').trim();
  const actorRole = String(currentUser?.role || '').toUpperCase();
  const canManage = ['ADMIN', 'SUPER_ADMIN', 'OWNER'].includes(actorRole);

  const [directory, setDirectory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [togglingName, setTogglingName] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualRole, setManualRole] = useState('STAFF');
  const [addingManual, setAddingManual] = useState(false);

  const loadEligibleStaffAndAgents = async () => {
    setLoading(true);
    try {
      // 1. Fetch existing hotline_agents records
      const { data: agentRows } = await supabase
        .from('hotline_agents')
        .select('*')
        .order('agent_name', { ascending: true });

      // 2. Fetch Staff/Admin/Owner identities from staff_sessions (guaranteed to exist)
      const { data: sessionRows } = await supabase
        .from('staff_sessions')
        .select('user_name, user_role')
        .in('user_role', ELIGIBLE_ROLES);

      // 3. Optional: Also merge from `profiles` table if it exists in this Supabase project
      let profileRows = [];
      try {
        const { data: pData } = await supabase
          .from('profiles')
          .select('full_name, username, role')
          .in('role', ['STAFF', 'ADMIN', 'SUPER_ADMIN', 'OWNER', 'CASHIER', 'staff', 'admin', 'owner']);
        if (pData) profileRows = pData;
      } catch (e) {}

      // Merge unique Staff/Admin/Owner accounts into a unified directory
      const map = new Map();

      // Always include the currently logged-in Admin/Owner so they can assign themselves easily
      if (actorName && ELIGIBLE_ROLES.includes(actorRole)) {
        map.set(actorName.toLowerCase(), {
          agent_name: actorName,
          agent_role: actorRole,
          is_call_agent: false,
          is_online: false,
          assigned_by: null,
          assigned_at: null
        });
      }

      (sessionRows || []).forEach((s) => {
        const name = String(s.user_name || '').trim();
        const role = String(s.user_role || 'STAFF').toUpperCase();
        if (name && ELIGIBLE_ROLES.includes(role) && !map.has(name.toLowerCase())) {
          map.set(name.toLowerCase(), {
            agent_name: name,
            agent_role: role,
            is_call_agent: false,
            is_online: false,
            assigned_by: null,
            assigned_at: null
          });
        }
      });

      (profileRows || []).forEach((p) => {
        const name = String(p.full_name || p.username || '').trim();
        const role = String(p.role || 'STAFF').toUpperCase();
        if (name && ELIGIBLE_ROLES.includes(role) && !map.has(name.toLowerCase())) {
          map.set(name.toLowerCase(), {
            agent_name: name,
            agent_role: role,
            is_call_agent: false,
            is_online: false,
            assigned_by: null,
            assigned_at: null
          });
        }
      });

      // Overlay authoritative hotline_agents data
      (agentRows || []).forEach((a) => {
        const name = String(a.agent_name || '').trim();
        if (!name) return;
        map.set(name.toLowerCase(), {
          agent_name: name,
          agent_role: String(a.agent_role || 'STAFF').toUpperCase(),
          is_call_agent: Boolean(a.is_call_agent),
          is_online: Boolean(a.is_online),
          assigned_by: a.assigned_by,
          assigned_at: a.assigned_at
        });
      });

      const mergedList = Array.from(map.values()).sort((a, b) => {
        if (a.is_call_agent !== b.is_call_agent) return a.is_call_agent ? -1 : 1;
        return a.agent_name.localeCompare(b.agent_name);
      });

      setDirectory(mergedList);
    } catch (err) {
      console.error('Error loading Call Agent directory:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (canManage) loadEligibleStaffAndAgents();
  }, [canManage]);

  if (!canManage) {
    return (
      <div className="bg-white p-8 rounded-3xl border border-red-100 text-center">
        <p className="text-2xl">🔒</p>
        <h3 className="text-sm font-black text-slate-900 mt-2">Admins & Owners Only</h3>
        <p className="text-xs text-slate-500 mt-1">
          Only Admins and Owners can assign or remove the Call Agent additional role.
        </p>
      </div>
    );
  }

  const handleToggleCallAgent = async (member) => {
    setTogglingName(member.agent_name);
    const nextState = !member.is_call_agent;
    const nowIso = new Date().toISOString();

    try {
      const { error } = await supabase.from('hotline_agents').upsert(
        {
          agent_name: member.agent_name,
          agent_role: member.agent_role,
          is_call_agent: nextState,
          // If revoked, immediately force offline so they stop receiving calls
          is_online: nextState ? member.is_online : false,
          assigned_by: actorName,
          assigned_at: nowIso,
          last_ping_at: nowIso
        },
        { onConflict: 'agent_name' }
      );

      if (error) throw error;

      setDirectory((prev) =>
        prev.map((m) =>
          m.agent_name.toLowerCase() === member.agent_name.toLowerCase()
            ? { ...m, is_call_agent: nextState, is_online: nextState ? m.is_online : false, assigned_by: actorName, assigned_at: nowIso }
            : m
        )
      );

      logStaffAction(
        'CALL_AGENT_ROLE_UPDATED',
        `${nextState ? 'ASSIGNED' : 'REVOKED'} Call Agent Role for ${member.agent_name} (${member.agent_role})`,
        { category: 'HOTLINE', targetAgent: member.agent_name, granted: nextState },
        currentUser
      );

      if (typeof onRolesChanged === 'function') onRolesChanged();
    } catch (err) {
      alert('Failed to update Call Agent role: ' + err.message);
    } finally {
      setTogglingName('');
    }
  };

  const handleManualAssign = async (e) => {
    e.preventDefault();
    const cleanName = manualName.trim();
    if (!cleanName) return;
    setAddingManual(true);
    const nowIso = new Date().toISOString();

    try {
      const { error } = await supabase.from('hotline_agents').upsert(
        {
          agent_name: cleanName,
          agent_role: manualRole,
          is_call_agent: true,
          is_online: false,
          assigned_by: actorName,
          assigned_at: nowIso,
          last_ping_at: nowIso
        },
        { onConflict: 'agent_name' }
      );

      if (error) throw error;

      logStaffAction(
        'CALL_AGENT_ROLE_UPDATED',
        `ASSIGNED Call Agent Role to ${cleanName} (${manualRole})`,
        { category: 'HOTLINE', targetAgent: cleanName, granted: true },
        currentUser
      );

      setManualName('');
      await loadEligibleStaffAndAgents();
      if (typeof onRolesChanged === 'function') onRolesChanged();
    } catch (err) {
      alert('Failed to assign Call Agent: ' + err.message);
    } finally {
      setAddingManual(false);
    }
  };

  const activeCallAgentsCount = directory.filter((d) => d.is_call_agent).length;

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-white p-5 rounded-3xl border border-blue-100 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-extrabold uppercase">
            🛡️ Admin & Owner Exclusive Control
          </span>
          <h2 className="text-base font-black text-slate-900 mt-1.5">
            Assign Additional "Call Agent" Role
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Grant or revoke hotline access for Staff, Admins, and Owners without changing their main role or POS permissions.
          </p>
        </div>
        <div className="px-4 py-2.5 rounded-2xl bg-blue-50 border border-blue-100 text-center shrink-0">
          <p className="text-[10px] font-extrabold text-blue-600 uppercase">Authorized Call Agents</p>
          <p className="text-xl font-black text-blue-800">{activeCallAgentsCount}</p>
        </div>
      </div>

      {/* Quick Assign Form (For newly created Staff who haven't opened Hotline yet) */}
      <form
        onSubmit={handleManualAssign}
        className="bg-white p-4 rounded-2xl border border-slate-100 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 text-xs"
      >
        <input
          type="text"
          placeholder="Exact Staff / Admin / Owner Full Name or Username..."
          value={manualName}
          onChange={(e) => setManualName(e.target.value)}
          className="flex-1 p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold focus:outline-none focus:border-blue-500"
        />
        <select
          value={manualRole}
          onChange={(e) => setManualRole(e.target.value)}
          className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold"
        >
          <option value="STAFF">STAFF</option>
          <option value="ADMIN">ADMIN</option>
          <option value="OWNER">OWNER</option>
        </select>
        <button
          type="submit"
          disabled={addingManual}
          className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold shadow-xs whitespace-nowrap transition"
        >
          {addingManual ? 'Assigning...' : '+ Assign Call Agent Role'}
        </button>
      </form>

      {/* Staff/Admin/Owner Directory Table */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-extrabold text-slate-500 uppercase whitespace-nowrap">
                <th className="p-3.5">Team Member</th>
                <th className="p-3.5">Primary Role</th>
                <th className="p-3.5">Additional Role Status</th>
                <th className="p-3.5">Updated By</th>
                <th className="p-3.5 text-right">Call Agent Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {directory.map((member) => (
                <tr key={member.agent_name} className="hover:bg-blue-50/30">
                  <td className="p-3.5 font-extrabold text-slate-900">
                    {member.agent_name}
                    {member.agent_name.toLowerCase() === actorName.toLowerCase() && (
                      <span className="ml-2 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px]">You</span>
                    )}
                  </td>
                  <td className="p-3.5">
                    <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[10px] font-extrabold uppercase">
                      {member.agent_role}
                    </span>
                  </td>
                  <td className="p-3.5">
                    {member.is_call_agent ? (
                      <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                        🎧 CALL AGENT ACTIVE
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-400 text-[10px] font-bold">
                        No Hotline Access
                      </span>
                    )}
                  </td>
                  <td className="p-3.5 text-slate-500 text-[11px]">
                    {member.assigned_by ? `${member.assigned_by}` : '-'}
                  </td>
                  <td className="p-3.5 text-right">
                    <button
                      type="button"
                      disabled={togglingName === member.agent_name}
                      onClick={() => handleToggleCallAgent(member)}
                      className={`px-4 py-2 rounded-xl font-extrabold text-[11px] transition active:scale-95 ${
                        member.is_call_agent
                          ? 'bg-red-50 hover:bg-red-100 text-red-600 border border-red-200'
                          : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-xs'
                      }`}
                    >
                      {togglingName === member.agent_name
                        ? 'Saving...'
                        : member.is_call_agent
                        ? 'Revoke Role'
                        : 'Assign Call Agent'}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && directory.length === 0 && (
                <tr>
                  <td colSpan="5" className="p-8 text-center text-slate-400 font-bold">
                    No staff records found yet. Use the form above to assign your first Call Agent!
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
