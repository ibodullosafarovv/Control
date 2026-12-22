const timer = document.querySelector('.timer');
const readout = timer.querySelector('[role=timer]');
const status = timer.querySelector('[role=status]');
const play = document.querySelector('#play');
const reset = document.querySelector('#reset');
const less = document.querySelector('#less');
const more = document.querySelector('#more');
const originalTitle = document.title;
const playShape = play.querySelector('path').getAttribute('d');
const minute = 60000;
let duration = 25;
let remaining = duration * minute;
let deadline = 0;
let interval;

function paintTime() {
  const seconds = Math.ceil(remaining / 1000);
  const time = [Math.floor(seconds / 60), seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
  if (readout.textContent !== time) readout.textContent = time;
  if (deadline && !document.title.startsWith(time)) document.title = time + ' · Control';
}

function showState(message) {
  const active = Boolean(deadline) || remaining < duration * minute;
  document.querySelector('.hero').classList.toggle('engaged', active);
  reset.hidden = !active;
  less.disabled = active || duration === 5;
  more.disabled = active || duration === 90;
  play.querySelector('span').textContent = deadline ? 'Pause' : active ? 'Resume' : 'Start focus';
  play.querySelector('path').setAttribute('d', deadline ? 'M2 1h4v14H2zm8 0h4v14h-4z' : playShape);
  status.textContent = message;
  document.title = originalTitle;
  paintTime();
}

function stop(completed) {
  clearInterval(interval);
  deadline = 0;
  remaining = duration * minute;
  showState(completed ? 'Session complete' : 'Timer reset');
  if (completed) {
    document.title = 'Session complete · Control';
    play.querySelector('span').textContent = 'Start again';
    readout.textContent = 'Done';
  }
}

function tick() {
  remaining = Math.max(0, deadline - Date.now());
  if (remaining === 0) stop(true);
  else paintTime();
}

play.onclick = () => {
  if (deadline) {
    tick();
    if (!deadline) return;
    clearInterval(interval);
    deadline = 0;
    showState('Paused');
  } else {
    deadline = Date.now() + remaining;
    interval = setInterval(tick, 250);
    showState('Focus session started');
  }
};
reset.onclick = () => {
  stop(false);
  play.focus();
};
function adjust(change) {
  duration += change;
  remaining = duration * minute;
  showState(duration + ' minutes');
  const dial = timer.querySelector('.dial');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dial.animate([{backgroundPositionX: 'calc(50% + ' + change * 7 + 'px)'}, {backgroundPositionX: '50%'}],
      {duration: 220, easing: 'ease-out'});
  }
}
less.onclick = () => adjust(-5);
more.onclick = () => adjust(5);
document.addEventListener('visibilitychange', () => {
  if (deadline) tick();
});
timer.hidden = false;

const dialog = document.querySelector('dialog');
for (const preview of document.querySelectorAll('.preview')) {
  preview.onclick = event => {
    event.preventDefault();
    const image = preview.querySelector('img').cloneNode();
    image.loading = 'eager';
    dialog.querySelector('img')?.remove();
    dialog.append(image);
    dialog.showModal();
    dialog.scrollLeft = (dialog.scrollWidth - dialog.clientWidth) / 2;
  };
}
dialog.onclick = event => {
  if (event.target === dialog) dialog.close();
};

// Keep one screenshot visible in the side-by-side layout.
const desktop = matchMedia('(min-width:901px)');
for (const step of document.querySelectorAll('.steps details')) {
  const summary = step.querySelector('summary');
  summary.onclick = event => {
    if (!step.open && !desktop.matches) {
      requestAnimationFrame(() => {
        if (summary.getBoundingClientRect().top < 0) summary.scrollIntoView({block: 'start'});
      });
    }
    if (step.open && desktop.matches) {
      event.preventDefault();
    }
  };
}
desktop.onchange = () => {
  if (desktop.matches && !document.querySelector('.steps [open]')) {
    document.querySelector('.steps details').open = true;
  }
};
