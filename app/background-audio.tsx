"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, CloudRain, Headphones, Pause, Play, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AMBIENT_TRACKS, AmbientSound, DEFAULT_AMBIENT, parseAmbientPreferences, type AmbientKind, type AmbientPreferences } from "@/lib/ambient-sound";

const PREFERENCE_KEY = "zhidu-ambient-v1";
type PlaybackStatus = "off" | "starting" | "playing" | "interrupted";

export function useBackgroundAudio() {
  const [preferences, setPreferences] = useState<AmbientPreferences>(DEFAULT_AMBIENT);
  const preferencesRef = useRef(preferences);
  const [enabled, setEnabled] = useState(false);
  const wanted = useRef(false);
  const [status, setStatus] = useState<PlaybackStatus>("off");
  const [notice, setNotice] = useState("");
  const alive = useRef(true), request = useRef(0);
  const audio = useRef<AmbientSound | null>(null);
  if (!audio.current) audio.current = new AmbientSound(next => { if (alive.current && wanted.current) setStatus(next); });

  useEffect(() => {
    alive.current = true;
    try {
      const saved = JSON.parse(localStorage.getItem(PREFERENCE_KEY) || "{}");
      const restored = parseAmbientPreferences(saved);
      // Introduce the new rain-and-thunder default once; later choices and volume persist.
      if (saved?.revision !== 3) restored.kind = DEFAULT_AMBIENT.kind;
      preferencesRef.current = restored; setPreferences(restored);
    } catch { /* Optional device preference. */ }
    const leave = () => { request.current++; wanted.current = false; setEnabled(false); setStatus("off"); audio.current?.dispose(); };
    window.addEventListener("pagehide", leave);
    return () => { alive.current = false; request.current++; wanted.current = false; window.removeEventListener("pagehide", leave); audio.current?.dispose(); };
  }, []);

  async function start() {
    const ticket = ++request.current;
    setStatus("starting"); setNotice("");
    try {
      const current = preferencesRef.current;
      const played = await audio.current!.play(current.kind, current.volume);
      if (alive.current && wanted.current && ticket === request.current) setStatus(played ? "playing" : "interrupted");
    } catch {
      if (alive.current && wanted.current && ticket === request.current) {
        wanted.current = false; setEnabled(false); setStatus("off");
        setNotice("暂时无法播放背景音，请点击开关重试，或检查浏览器的声音设置。");
      }
    }
  }

  function toggle(next: boolean) {
    wanted.current = next; setEnabled(next); setNotice("");
    if (next) void start();
    else { request.current++; setStatus("off"); audio.current?.stop(); }
  }

  function updatePreferences(patch: Partial<AmbientPreferences>) {
    const previous = preferencesRef.current, next = parseAmbientPreferences({ ...previous, ...patch });
    preferencesRef.current = next; setPreferences(next);
    try { localStorage.setItem(PREFERENCE_KEY, JSON.stringify({ ...next, revision: 3 })); } catch { /* Notebook saving remains independent. */ }
    audio.current?.setVolume(next.volume);
    if (wanted.current && next.kind !== previous.kind) void start();
  }

  return { enabled, status, notice, preferences, toggle, updatePreferences, resume: start,
    duck: (milliseconds: number) => audio.current?.duck(milliseconds), releaseDuck: () => audio.current?.releaseDuck() };
}

export function BackgroundAudioSettings({ audio }: { audio: ReturnType<typeof useBackgroundAudio> }) {
  const id = useId();
  const { preferences, enabled, status } = audio;
  const track = AMBIENT_TRACKS.find(item => item.id === preferences.kind)!;
  const statusText = audio.notice || (status === "starting" ? "正在开启背景音…" : status === "interrupted" ? "播放已暂停，点击继续播放。" : enabled ? preferences.volume === 0 ? "背景音已开启 · 音量为 0" : `正在播放 · ${track.title}` : "背景音已关闭");
  return <div className="ambient-settings">
    <a className="ambient-original" href="https://www.rainymood.com" target="_blank" rel="noopener noreferrer" onClick={() => audio.toggle(false)}><Headphones size={21}/><span><strong>Rainy Mood 原声</strong><small>打开官网 · 新标签页 · 需要联网</small></span></a>
    <p className="ambient-original-note">喜欢官网的声音，可直接打开；本页雨声会暂停，原声在官网控制。</p>
    <div className="feedback-setting-row ambient-toggle"><label htmlFor={`${id}-playing`}><strong><CloudRain size={18}/>内置雨声</strong><span>雨幕与远雷，舒缓循环</span></label><Switch id={`${id}-playing`} aria-label="开启背景音" checked={enabled} onCheckedChange={audio.toggle}/></div>
    <p className="ambient-section-label" id={`${id}-label`}>选择声音</p>
    <RadioGroup aria-labelledby={`${id}-label`} value={preferences.kind} onValueChange={kind => audio.updatePreferences({ kind: kind as AmbientKind })} className="ambient-choices ambient-natural-choices">
      {AMBIENT_TRACKS.filter(item => item.id === "rainstorm").map(item => <label key={item.id} htmlFor={`${id}-${item.id}`} className="ambient-choice" data-selected={item.id === preferences.kind}>
        <span><strong><CloudRain size={17}/>{item.title}</strong><small>{item.description}</small></span><RadioGroupItem id={`${id}-${item.id}`} aria-label={item.title} value={item.id}/>
      </label>)}
      <details className="ambient-extra-sounds" open={preferences.kind !== "rainstorm" || undefined}><summary>更多声音<ChevronDown size={14}/></summary><div className="ambient-choices">
        {AMBIENT_TRACKS.filter(item => item.id !== "rainstorm").map(item => <label key={item.id} htmlFor={`${id}-${item.id}`} className="ambient-choice" data-selected={item.id === preferences.kind}><span><strong>{item.title}</strong><small>{item.description}</small></span><RadioGroupItem id={`${id}-${item.id}`} aria-label={item.title} value={item.id}/></label>)}
      </div></details>
    </RadioGroup>
    <div className="feedback-volume ambient-volume"><div><span>背景音音量</span><strong>{preferences.volume}%</strong></div><Slider aria-label="背景音音量" min={0} max={100} step={5} value={[preferences.volume]} onValueChange={([volume]) => audio.updatePreferences({ volume })}/></div>
    <p className={`ambient-status ${enabled ? "is-on" : ""}`} role="status">{statusText}</p>
    {status === "interrupted" && <Button variant="outline" type="button" onClick={() => void audio.resume()} className="ambient-resume"><Play size={15}/>继续播放</Button>}
    <p className="ambient-note">每次打开默认关闭，只记住声音类型和音量。开启后，关上此面板也会继续播放。</p>
    <div className="ambient-links"><details><summary>录音来源</summary><span>{AMBIENT_TRACKS.filter(item => "source" in item).map(item => "page" in item && <a key={item.id} href={item.page} target="_blank" rel="noopener noreferrer">{item.title} · {item.author}</a>)}<a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener noreferrer">CC0 许可</a></span></details></div>
  </div>;
}

export function BackgroundAudioQuickControl({ audio }: { audio: ReturnType<typeof useBackgroundAudio> }) {
  const track = AMBIENT_TRACKS.find(item => item.id === audio.preferences.kind)!;
  const playing = audio.enabled && audio.status !== "interrupted";
  return <div className="focus-audio-control">
    <button type="button" className="focus-audio-play" aria-label={playing ? "关闭背景音" : audio.status === "interrupted" ? "继续播放背景音" : "开启背景音"} aria-pressed={audio.enabled} onClick={() => audio.status === "interrupted" ? void audio.resume() : audio.toggle(!audio.enabled)}>{playing ? <Pause size={18}/> : <Play size={18}/>}</button>
    <Popover><PopoverTrigger asChild><button type="button" className="focus-audio-options" aria-label="选择背景音和音量"><CloudRain size={18}/><span>{track.title}<small>{audio.status === "starting" ? "正在载入…" : audio.status === "interrupted" ? "已暂停" : audio.enabled ? audio.preferences.volume === 0 ? "已开启 · 静音" : `正在播放 · ${audio.preferences.volume}%` : "背景音已关闭"}</small></span><ChevronDown size={14}/></button></PopoverTrigger><PopoverContent className="focus-audio-popover" side="top" align="start" sideOffset={12}><div className="focus-audio-popover-title"><Volume2 size={18}/><strong>背景音</strong></div><BackgroundAudioSettings audio={audio}/></PopoverContent></Popover>
    {audio.notice && <span className="focus-audio-error" role="status">{audio.notice}</span>}
  </div>;
}
