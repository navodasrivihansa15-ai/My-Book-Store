import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient'; // Adjust path if needed

export default function AndroidPhoneBridgeSetup({ currentUser }) {
  const actorName = String(currentUser?.full_name || currentUser?.username || 'Admin').trim();
  const [config, setConfig] = useState({
    webhook_secret: 'ALEXANDRIA-PHONE-2026',
    is_enabled: true,
    auto_sms_template:
      'Alexandria Bookshop ඇමතුවාට ස්තූතියි! අපි දැන් කාර්යබහුලයි. ඔබේ Voice Message එකක් තබන්න මෙතන click කරන්න: {voicemail_url}'
  });
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [testPhone, setTestPhone] = useState('0771234567');
  const [testing, setTesting] = useState(false);

  // Dynamically derive Supabase RPC Endpoint & Live Voicemail Link
  const supabaseUrl =
    supabase?.supabaseUrl ||
    import.meta.env.VITE_SUPABASE_URL ||
    'https://YOUR-PROJECT-ID.supabase.co';
  const webhookUrl = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/handle_android_hotline_event`;
  const publicVoicemailUrl = `${window.location.origin}/voicemail?phone={call_number}`;

  useEffect(() => {
    const loadConfig = async () => {
      const { data } = await supabase.from('hotline_phone_config').select('*').eq('id', 1).maybeSingle();
      if (data) {
        setConfig((prev) => ({
          webhook_secret: data.webhook_secret || 'ALEXANDRIA-PHONE-2026',
          is_enabled: Boolean(data.is_enabled),
          auto_sms_template: data.auto_sms_template || prev.auto_sms_template
        }));
      }
    };
    loadConfig();
  }, []);

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { error } = await supabase.from('hotline_phone_config').upsert({
        id: 1,
        webhook_secret: config.webhook_secret.trim(),
        is_enabled: config.is_enabled,
        auto_sms_template: config.auto_sms_template.trim(),
        updated_by: actorName,
        updated_at: new Date().toISOString()
      });
      if (error) throw error;
      alert('✅ Android Phone Bridge configuration saved!');
    } catch (err) {
      alert('Failed to save config: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const copyText = (key, text) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  // Simulator to verify Live Caller ID Popup & Missed Call flow without needing a real phone call
  const triggerTestEvent = async (eventType) => {
    setTesting(true);
    try {
      const { data, error } = await supabase.rpc('handle_android_hotline_event', {
        p_webhook_secret: config.webhook_secret,
        p_event_type: eventType,
        p_phone: testPhone.trim() || '0771234567',
        p_caller_name: 'Test Reader (Phone)'
      });
      if (error) throw error;
      if (!data?.ok) alert('Bridge returned error: ' + (data?.error || 'Unknown'));
    } catch (err) {
      alert('Test failed: ' + err.message);
    } finally {
      setTesting(false);
    }
  };

  const smsReadyText = config.auto_sms_template.replace('{voicemail_url}', publicVoicemailUrl);

  const macroPayloads = [
    {
      key: 'RINGING',
      title: '1. Call Incoming (Triggers Live PC Caller ID Popup)',
      body: JSON.stringify({
        p_webhook_secret: config.webhook_secret,
        p_event_type: 'RINGING',
        p_phone: '{call_number}',
        p_caller_name: '{call_name}'
      })
    },
    {
      key: 'ANSWERED',
      title: '2. Call Active / Answered (Marks Call Live)',
      body: JSON.stringify({
        p_webhook_secret: config.webhook_secret,
        p_event_type: 'ANSWERED',
        p_phone: '{call_number}',
        p_caller_name: '{call_name}'
      })
    },
    {
      key: 'MISSED',
      title: '3. Call Missed (Logs Missed Call + Triggers Auto SMS)',
      body: JSON.stringify({
        p_webhook_secret: config.webhook_secret,
        p_event_type: 'MISSED',
        p_phone: '{call_number}',
        p_caller_name: '{call_name}'
      })
    },
    {
      key: 'ENDED',
      title: '4. Call Ended (Calculates Duration & Closes Popup)',
      body: JSON.stringify({
        p_webhook_secret: config.webhook_secret,
        p_event_type: 'ENDED',
        p_phone: '{call_number}',
        p_caller_name: '{call_name}'
      })
    }
  ];

  return (
    <div className="space-y-5 text-xs">
      {/* Config & Toggle */}
      <form onSubmit={handleSaveConfig} className="bg-white p-5 rounded-3xl border border-blue-100 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-extrabold uppercase">
              📱 Method 2 • Rs. 0 Android Hybrid Hotline
            </span>
            <h2 className="text-base font-black text-slate-900 mt-1">Android Phone Bridge (MacroDroid Webhook)</h2>
            <p className="text-slate-500 mt-0.5">
              Connect an old Android phone (or SLT forwarded SIM) for live PC Caller ID, Missed Calls tracking, and Auto-SMS Voicemail links.
            </p>
          </div>
          <label className="flex items-center gap-2 cursor-pointer bg-slate-50 px-3.5 py-2 rounded-2xl border border-slate-200 shrink-0">
            <input
              type="checkbox"
              checked={config.is_enabled}
              onChange={(e) => setConfig({ ...config, is_enabled: e.target.checked })}
              className="w-4 h-4 accent-blue-600"
            />
            <span className="font-extrabold text-slate-800">{config.is_enabled ? '🟢 Bridge Enabled' : '🔴 Bridge Paused'}</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block font-extrabold text-slate-700 mb-1">Webhook Secret Key</label>
            <input
              type="text"
              required
              value={config.webhook_secret}
              onChange={(e) => setConfig({ ...config, webhook_secret: e.target.value })}
              className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-blue-700"
            />
          </div>
          <div>
            <label className="block font-extrabold text-slate-700 mb-1">MacroDroid HTTP POST URL</label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={webhookUrl}
                className="flex-1 p-2.5 bg-slate-100 border border-slate-200 rounded-xl font-mono text-[11px] text-slate-600"
              />
              <button
                type="button"
                onClick={() => copyText('URL', webhookUrl)}
                className="px-3.5 py-2 bg-blue-600 text-white font-extrabold rounded-xl shrink-0"
              >
                {copiedKey === 'URL' ? '✅ Copied' : 'Copy'}
              </button>
            </div>
          </div>
        </div>

        <div>
          <label className="block font-extrabold text-slate-700 mb-1">
            Auto-SMS Text for MacroDroid (Missed Call Reply)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows="2"
              value={smsReadyText}
              readOnly
              className="flex-1 p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-700"
            />
            <button
              type="button"
              onClick={() => copyText('SMS', smsReadyText)}
              className="px-4 py-2.5 bg-indigo-600 text-white font-extrabold rounded-xl shrink-0"
            >
              {copiedKey === 'SMS' ? '✅ Copied SMS' : '📋 Copy SMS Text'}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-extrabold shadow-xs"
        >
          {saving ? 'Saving...' : '💾 Save Bridge Settings'}
        </button>
      </form>

      {/* Live Simulator */}
      <div className="bg-slate-900 text-white p-5 rounded-3xl shadow-md space-y-3">
        <h3 className="text-sm font-black">🧪 Live Android Bridge Simulator (Test Right Now)</h3>
        <p className="text-slate-300 text-[11px]">
          Simulate incoming, answered, missed, and ended Android calls to test your Live Caller ID Popup before configuring MacroDroid.
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="tel"
            value={testPhone}
            onChange={(e) => setTestPhone(e.target.value)}
            placeholder="0771234567"
            className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white font-mono font-bold w-40"
          />
          <button type="button" disabled={testing} onClick={() => triggerTestEvent('RINGING')} className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-extrabold">
            📞 Simulate Ring
          </button>
          <button type="button" disabled={testing} onClick={() => triggerTestEvent('ANSWERED')} className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 font-extrabold">
            ✅ Simulate Answer
          </button>
          <button type="button" disabled={testing} onClick={() => triggerTestEvent('MISSED')} className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 font-extrabold">
            ⚠️ Simulate Missed
          </button>
          <button type="button" disabled={testing} onClick={() => triggerTestEvent('ENDED')} className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 font-extrabold">
            📵 Simulate End
          </button>
          <a
            href={`/voicemail?phone=${encodeURIComponent(testPhone)}`}
            target="_blank"
            rel="noreferrer"
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 font-extrabold"
          >
            🎙️ Open Customer Voicemail Page ↗
          </a>
        </div>
      </div>

      {/* MacroDroid Copy-Paste JSON Payloads */}
      <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-xs space-y-3">
        <h3 className="text-sm font-black text-slate-900">📋 MacroDroid JSON Request Bodies (1-Click Copy)</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {macroPayloads.map((p) => (
            <div key={p.key} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-extrabold text-slate-800">{p.title}</span>
                <button
                  type="button"
                  onClick={() => copyText(p.key, p.body)}
                  className="px-2.5 py-1 rounded-lg bg-blue-100 text-blue-700 font-extrabold text-[10px]"
                >
                  {copiedKey === p.key ? '✅ Copied' : 'Copy JSON'}
                </button>
              </div>
              <pre className="p-2 bg-white rounded-xl border border-slate-200 text-[10px] font-mono text-slate-700 overflow-x-auto">
                {p.body}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
