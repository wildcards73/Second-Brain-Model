import React, { useEffect, useRef, useState } from 'react';
import type { SettingsSection } from '../types/brain';

const sections: { id: SettingsSection; label: string }[] = [
  { id: 'providers', label: 'AI Providers' },
  { id: 'connections', label: 'Connections' },
  { id: 'agent-defaults', label: 'Agent Defaults' },
  { id: 'security', label: 'Security & Privacy' },
  { id: 'storage', label: 'Vault & Storage' },
  { id: 'plugins', label: 'Plugins & Updates' },
  { id: 'preferences', label: 'Preferences' },
];
const button = 'inline-flex items-center justify-center rounded-lg border border-cyan-500/35 bg-[#0b1930] text-xs font-medium text-cyan-100 px-3 py-2 hover:border-cyan-300 cursor-pointer transition-colors';

export function SettingsWorkspace({ section, onChange, children }: {
  section: SettingsSection;
  onChange: (section: SettingsSection) => void;
  children: React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeSection = section === 'mcp' ? 'connections' : section;
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [section]);
  return (
    <div ref={scrollRef} className="absolute inset-0 overflow-y-auto p-4 lg:p-5 space-y-4 text-slate-200 bg-[#040d1a]">
      <nav aria-label="Application settings" className="sticky top-0 z-10 flex flex-wrap gap-1.5 rounded-xl border border-cyan-500/25 bg-[#07162a] p-1.5">
        {sections.map(item => (
          <button key={item.id} type="button" aria-pressed={activeSection === item.id}
            onClick={() => onChange(item.id)}
            className={`flex-1 min-w-28 ${button} ${activeSection === item.id ? '!border-cyan-300/60 !bg-cyan-500/25 !text-white' : ''}`}>
            {item.label}
          </button>
        ))}
      </nav>
      <div key={section} className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}

export function PreferencesPanel({ focusMode, onToggleFocusMode, motto, onUpdateMotto, onEditProfile }: {
  focusMode: boolean;
  onToggleFocusMode: () => void;
  motto: string;
  onUpdateMotto: (value: string) => void;
  onEditProfile: () => void;
}) {
  const [draft, setDraft] = useState(motto);
  useEffect(() => { setDraft(motto); }, [motto]);
  return (
    <section className="rounded-xl border border-cyan-500/25 bg-[#07162a] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 pb-3">
        <div><h3 className="text-sm font-semibold text-white">Focus mode</h3>
          <p className="text-xs text-slate-400 mt-1">Dim the knowledge-map tools in this session; the header shortcut stays available.</p></div>
        <button type="button" aria-pressed={focusMode} aria-label="Focus mode" className={button} onClick={onToggleFocusMode}>{focusMode ? 'On' : 'Off'}</button>
      </div>
      <form className="space-y-2 border-b border-cyan-500/20 pb-4" onSubmit={e => { e.preventDefault(); if (draft.trim()) onUpdateMotto(draft.trim()); }}>
        <label htmlFor="preferences-motto" className="block text-xs font-semibold text-slate-200">Header motto</label>
        <div className="flex flex-wrap gap-2">
          <input id="preferences-motto" type="text" value={draft} onChange={e => setDraft(e.target.value)}
            className="min-w-40 flex-1 rounded-lg border border-cyan-500/30 bg-[#040d1b] px-3 py-2 text-sm text-white" />
          <button type="submit" disabled={!draft.trim() || draft.trim() === motto} className={button + ' disabled:opacity-40 disabled:cursor-not-allowed'}>Save motto</button>
        </div>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-white">Identity &amp; mission</h3>
          <p className="text-xs text-slate-400 mt-1">Edit the mission and personal principle displayed in your workspace.</p></div>
        <button type="button" onClick={onEditProfile} className={button}>Edit profile</button>
      </div>
    </section>
  );
}
