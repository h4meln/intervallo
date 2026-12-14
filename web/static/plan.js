export function editSequence(p) {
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
  const items = p.Sequence;
  items.splice(to, 0, items.splice(from, 1)[0]);
  let timed = false;
  items.forEach((s, i) => {
    if (!s.Seconds && (p.AutoResume || i < items.length - 1)) {
      s.Seconds = 5;
      timed = true;
    }
  });
  return timed;
}
