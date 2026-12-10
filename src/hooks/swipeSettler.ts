/** Wait for the wheel stream (including trackpad momentum) to go quiet. */
export function createSwipeSettler(delay: number, onSettled: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    touch() {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        onSettled();
      }, delay);
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
