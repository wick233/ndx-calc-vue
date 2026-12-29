import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

export function useChartWidth(initialWidth) {
  const frame = ref(null);
  const width = ref(initialWidth);
  let observer;
  onMounted(() => {
    width.value = frame.value.clientWidth || initialWidth;
    if (typeof ResizeObserver === 'undefined') return;
    observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) width.value = entry.contentRect.width;
    });
    observer.observe(frame.value);
  });
  onBeforeUnmount(() => observer?.disconnect());
  return { frame, width };
}

function svgPoint(event) {
  const svg = event.currentTarget;
  const bounds = svg.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  const { width, height } = svg.viewBox.baseVal;
  return {
    x: (event.clientX - bounds.left) * width / bounds.width,
    y: (event.clientY - bounds.top) * height / bounds.height,
  };
}

export function useChartInteraction(points, xFor, focusAt = null) {
  const activeIndex = ref(null);
  const pointerY = ref(null);

  function clearSelection() {
    activeIndex.value = null;
    pointerY.value = null;
  }

  function track(event) {
    const point = svgPoint(event);
    const items = points();
    if (!point || !items.length) return clearSelection();
    let closest = 0;
    let distance = Infinity;
    for (let i = 0; i < items.length; i++) {
      const delta = Math.abs(xFor(items[i]) - point.x);
      if (delta < distance) {
        closest = i;
        distance = delta;
      }
    }
    pointerY.value = point.y;
    activeIndex.value = closest;
  }

  function keydown(event) {
    const last = points().length - 1;
    if (event.key === 'Escape' || last < 0) return clearSelection();
    const index = activeIndex.value;
    switch (event.key) {
      case 'Home': activeIndex.value = 0; break;
      case 'End': activeIndex.value = last; break;
      case 'ArrowLeft': activeIndex.value = index == null ? last : Math.max(0, index - 1); break;
      case 'ArrowRight': activeIndex.value = index == null ? 0 : Math.min(last, index + 1); break;
      default: return;
    }
    event.preventDefault();
    pointerY.value = null;
  }

  watch(points, clearSelection);
  const events = {
    pointermove: track,
    pointerdown: track,
    pointercancel: clearSelection,
    pointerleave(event) {
      if (event.pointerType !== 'touch') clearSelection();
    },
    focus() {
      if (focusAt && activeIndex.value == null && points().length) {
        activeIndex.value = focusAt === 'last' ? points().length - 1 : 0;
      }
    },
    blur: clearSelection,
    keydown,
  };
  return { activeIndex, pointerY, events };
}
