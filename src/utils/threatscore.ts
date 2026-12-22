export const getThreatScoreColor = (score: number): string => {
  if (score === 0) return "#00C853";
  if (score >= 1 && score <= 24) return "#FFD600";
  if (score >= 25 && score <= 50) return "#FF9800";
  if (score >= 50 && score <= 75) return "#F44336";
  return "#B71C1C";
};
