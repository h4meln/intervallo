function expandLegacy(p) {
  if (Array.isArray(p.Sequence)) return;
  p.Sequence = [
    {
      Kind: "image",
      File: p.Opening,
      Design: p.Cards?.Opening,
      Seconds: p.OpeningSeconds,
    },
  ];
  if (p.Loop)
    p.Sequence.push({ Kind: "video", File: p.Loop, Seconds: p.LoopSeconds });
  else if (p.OpeningSeconds + p.LoopSeconds <= 86400)
    p.Sequence[0].Seconds += p.LoopSeconds;
  else p.Sequence.push({ ...p.Sequence[0], Seconds: p.LoopSeconds });
  p.Sequence.push({
    Kind: "image",
    File: p.Closing,
    Design: p.Cards?.Closing,
    Seconds: p.ResumeSeconds,
  });
  p.AutoResume = p.ResumeSeconds > 0;
}
export function moveSegment(p, from, to) {
  const continuous = p.BreakMode === "none";
  const first = Symbol(), second = Symbol();
  const order = [...(p.LeadIn || []), first,
    ...(continuous ? [] : [...p.Sequence, second]), ...(p.LeadOut || [])];
  const moved = order[from];
  if (!moved || moved === first || moved === second || !Number.isInteger(to) || to < 0 || to >= order.length)
    return false;
  order.splice(from, 1);
  order.splice(to, 0, moved);
  const a = order.indexOf(first), b = continuous ? a : order.indexOf(second);
  if (!continuous && b === a + 1)
    throw new Error("Conserva almeno un contenuto nell’intervallo.");
  if (a > 128 || b - a - 1 > 128 || order.length - b - 1 > 128)
    throw new Error("Puoi inserire fino a 128 contenuti per sezione.");
  p.LeadIn = order.slice(0, a);
  if (!continuous) p.Sequence = order.slice(a + 1, b);
  p.LeadOut = order.slice(b + 1);
  syncLast(p);
  return true;
}
export function manualStep(p, s, last) {
  return s.Advance ? s.Advance === "manual" : last && !p.AutoResume;
}
export function playsOnce(p, s, last) {
  return (
    manualStep(p, s, last) &&
    !(s.Advance ? s.Repeat : p.RepeatFinal) &&
    s.File?.startsWith("studio/Conto alla rovescia ")
  );
}
export function stepLabel(p, s, last, duration) {
  if (!manualStep(p, s, last)) return duration(s.Seconds);
  const limit = s.Advance ? s.MaxWait : p.MaxWait;
  const min = s.MinWait || 0;
  return min && limit
    ? duration(min) + " – " + duration(limit)
    : min
      ? "Dopo " + duration(min)
      : limit
        ? "Max " + duration(limit)
        : "Al comando";
}
export function syncLast(p) {
  const last = p.Sequence?.at(-1);
  p.AutoResume = last?.Advance !== "manual";
  p.MaxWait = p.AutoResume ? 0 : last.MaxWait || 0;
  p.RepeatFinal = !p.AutoResume && !!last.Repeat;
}
export function editSequence(p) {
  expandLegacy(p);
  p.LeadIn ??= [];
  p.LeadOut ??= [];
  for (const item of [...p.LeadIn, ...p.LeadOut]) item.Advance ||= "auto";
  for (const [i, s] of p.Sequence.entries()) {
    if (s.Advance) continue;
    const last = i === p.Sequence.length - 1;
    s.Advance = manualStep(p, s, last) ? "manual" : "auto";
    if (last) {
      s.MaxWait = p.MaxWait || 0;
      s.Repeat = !!p.RepeatFinal;
    }
  }
  syncLast(p);
}
