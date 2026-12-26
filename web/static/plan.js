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
  const order = [...(p.LeadIn || []), null, ...p.Sequence];
  const moved = order[from];
  if (!moved || !Number.isInteger(to) || to < 0 || to >= order.length)
    return false;
  order.splice(from, 1);
  order.splice(to, 0, moved);
  const split = order.indexOf(null);
  if (p.BreakMode !== "none" && split === order.length - 1)
    throw new Error("Conserva almeno un contenuto nell’intervallo.");
  if (split > 128 || order.length - split - 1 > 128)
    throw new Error("Puoi inserire fino a 128 contenuti per sezione.");
  p.LeadIn = order.slice(0, split);
  p.Sequence = order.slice(split + 1);
  const items = p.Sequence;
  let timed = false;
  items.forEach((s, i) => {
    if (!s.Seconds && (p.AutoResume || i < items.length - 1)) {
      s.Seconds = 5;
      timed = true;
    }
  });
  for (const item of p.LeadIn)
    if (!item.Seconds) {
      item.Seconds = 5;
      timed = true;
    }
  return timed;
}
