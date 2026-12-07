import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient'; // Adjust path if needed

const VOICEMAIL_TOPICS = [
  'පොත් ඇණවුම් / Book Order Inquiry',
  'ඇණවුම් විස්තර / Order & Delivery Status',
  'පොත් ඉල්ලීමක් / Special Book Request',
  'වෙනත් විමසීමක් / General Inquiry'
];

export default function PublicVoicemail() {
  const [callerName, setCallerName] = useState('');
  const [callerPhone, setCallerPhone] = useState('');
  const [topic, setTopic] = useState(VOICEMAIL_TOPICS[0]);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioBlob, setAudioBlob] = useState(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);

  // Auto-fill phone & name from SMS link (?phone=0771234567&name=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlPhone = params.get('phone');
    const urlName = params.get('name');
    if (urlPhone) setCallerPhone(urlPhone.trim());
    if (urlName) setCallerName(urlName.trim());

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    };
  }, []);

  const startRecording = async () => {
    setErrorMsg('');
    if (audioPreviewUrl) {
      URL.revokeObjectURL(audioPreviewUrl);
      setAudioPreviewUrl('');
      setAudioBlob(null);
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        setAudioBlob(blob);
        setAudioPreviewUrl(URL.createObjectURL(blob));
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setRecordSeconds(0);

      timerRef.current = setInterval(() => {
        setRecordSeconds((prev) => {
          if (prev >= 59) {
            stopRecording();
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      setErrorMsg('Please allow Microphone permission in your browser to record a voice message.');
    }
  };

  const stopRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSubmitVoicemail = async (e) => {
    e.preventDefault();
    if (!audioBlob) {
      setErrorMsg('Please record a voice message first.');
      return;
    }

    setUploading(true);
    setErrorMsg('');

    try {
      const cleanPhone = callerPhone.trim() || 'Phone Caller';
      const cleanName = callerName.trim() || 'Phone Reader';
      const ext = (audioBlob.type || '').includes('mp4') ? 'm4a' : 'webm';
      const fileName = `phone_vm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

      // 1. Upload audio recording to existing hotline-voicemails bucket
      const { error: uploadErr } = await supabase.storage
        .from('hotline-voicemails')
        .upload(fileName, audioBlob, { contentType: audioBlob.type || 'audio/webm' });

      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from('hotline-voicemails')
        .getPublicUrl(fileName);

      // 2. Link to recent missed ANDROID_PHONE call if found (within last 6 hours)
      let linkedCallId = null;
      if (callerPhone.trim()) {
        const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
        const { data: recentMissed } = await supabase
          .from('hotline_calls')
          .select('id')
          .eq('source', 'ANDROID_PHONE')
          .eq('caller_phone', cleanPhone)
          .in('status', ['MISSED', 'RINGING'])
          .gte('started_at', sixHoursAgo)
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (recentMissed?.id) {
          linkedCallId = recentMissed.id;
          await supabase
            .from('hotline_calls')
            .update({
              status: 'VOICEMAIL_LEFT',
              caller_name: cleanName !== 'Phone Reader' ? cleanName : undefined
            })
            .eq('id', linkedCallId);
        }
      }

      // 3. Insert into hotline_voicemails with source = 'ANDROID_PHONE'
      const { error: insertErr } = await supabase.from('hotline_voicemails').insert([{
        call_id: linkedCallId,
        source: 'ANDROID_PHONE',
        caller_name: cleanName,
        caller_phone: cleanPhone,
        ivr_topic: topic,
        audio_url: urlData.publicUrl,
        duration_seconds: recordSeconds || 1,
        is_read: false,
        resolution_status: 'PENDING'
      }]);

      if (insertErr) throw insertErr;
      setSubmitted(true);
    } catch (err) {
      console.error('Public voicemail submit error:', err);
      setErrorMsg('Failed to send voicemail. Please check your connection and try again.');
    } finally {
      setUploading(false);
    }
  };

  const formatSecs = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 pb-24 flex items-center justify-center">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-slate-100 overflow-hidden">

        {/* Royal Sapphire Header */}
        <div className="bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 p-6 text-white text-center">
          <span className="inline-block px-3 py-1 rounded-full bg-white/20 text-[10px] font-extrabold uppercase tracking-widest">
            Alexandria Smart Voice Box
          </span>
          <h1 className="text-2xl font-black mt-2">Leave a Voice Message</h1>
          <p className="text-xs text-blue-100 mt-1">
            ඇමතුම මඟහැරුණාට කණගාටුයි! ඔබේ පණිවිඩය පටිගත කර එවන්න — අපි ඉක්මනින්ම ඔබව අමතන්නම්.
          </p>
        </div>

        <div className="p-6">
          {submitted ? (
            <div className="py-6 text-center space-y-4">
              <div className="w-20 h-20 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-4xl">
                ✅
              </div>
              <h2 className="text-lg font-black text-slate-900">Voice Message Received!</h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Thank you <b>{callerName || 'Reader'}</b>. Our Alexandria Call Agents have received your voice message and will get back to <b>{callerPhone || 'you'}</b> shortly.
              </p>
              <Link className="inline-block w-full py-3.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-extrabold text-xs shadow-md" to="/">
                📚 Browse Alexandria Bookstore
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmitVoicemail} className="space-y-4 text-xs">
              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-bold text-center">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block font-extrabold text-slate-700 mb-1">Your Name / ඔබේ නම</label>
                <input
                  type="text"
                  required
                  placeholder="Enter your name"
                  value={callerName}
                  onChange={(e) => setCallerName(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-semibold focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block font-extrabold text-slate-700 mb-1">Phone Number / දුරකථන අංකය *</label>
                <input
                  type="tel"
                  required
                  placeholder="07XXXXXXXX"
                  value={callerPhone}
                  onChange={(e) => setCallerPhone(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-blue-700 focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block font-extrabold text-slate-700 mb-1">Topic / විෂය</label>
                <select
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold focus:bg-white focus:outline-none focus:border-blue-500"
                >
                  {VOICEMAIL_TOPICS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              {/* RECORDER BOX */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center space-y-3">
                <div className={`w-16 h-16 mx-auto rounded-full flex items-center justify-center text-3xl border-4 transition ${
                  isRecording ? 'bg-red-100 border-red-300 animate-pulse' : 'bg-blue-50 border-blue-200'
                }`}>
                  🎙️
                </div>

                {isRecording ? (
                  <>
                    <p className="text-lg font-black text-red-600 font-mono">
                      ● REC {formatSecs(recordSeconds)} / 01:00
                    </p>
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="w-full py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold shadow-sm active:scale-95 transition"
                    >
                      ⏹️ Stop Recording
                    </button>
                  </>
                ) : (
                  <>
                    {audioPreviewUrl && (
                      <div className="space-y-2 pb-1">
                        <p className="text-[11px] font-extrabold text-emerald-700">
                          ✅ Recorded ({formatSecs(recordSeconds)}) — Preview before sending:
                        </p>
                        <audio controls src={audioPreviewUrl} className="w-full h-10" />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={startRecording}
                      className="w-full py-3 rounded-xl bg-white border-2 border-blue-600 text-blue-600 hover:bg-blue-50 font-extrabold active:scale-95 transition"
                    >
                      {audioBlob ? '🔄 Record Again' : '🔴 Tap to Record Voice Message'}
                    </button>
                  </>
                )}
              </div>

              <button
                type="submit"
                disabled={uploading || !audioBlob || isRecording}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 hover:from-blue-800 hover:to-indigo-800 disabled:opacity-50 text-white font-black text-xs shadow-md active:scale-95 transition"
              >
                {uploading ? '⏳ Sending to Alexandria Voice Box...' : '📤 Send Voice Message'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
