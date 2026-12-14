// Restore the last confirmed appearance before the first paint of the next page.
try {
  const saved = JSON.parse(localStorage.getItem("studio-appearance"));
  if (saved)
    for (const key of ["theme", "accent", "density"])
      document.documentElement.dataset[key] = saved[key];
} catch {}
