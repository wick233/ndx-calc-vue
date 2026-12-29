// Convert the CSS pointer position to the SVG viewBox before snapping.
export function chartIndex(clientX, box, viewWidth, plotLeft, plotWidth, lastIndex) {
  const x = (clientX - box.left) * (viewWidth / box.width);
  const index = Math.round((x - plotLeft) / plotWidth * lastIndex);
  return Math.min(lastIndex, Math.max(0, index));
}

export function tooltipLeft(x, width, tipWidth, gap) {
  return x + gap + tipWidth > width ? Math.max(0, x - gap - tipWidth) : x + gap;
}
