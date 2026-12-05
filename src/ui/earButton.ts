import { h } from './dom';
import { earIcon } from './earIcon';

/** Library header button that opens the Training area (#/train). */
export function trainingButton(): HTMLButtonElement {
  const b = h('button', { class: 'icon-btn light train-btn', type: 'button', 'aria-label': 'Ear training', title: 'Training', 'data-act': 'training', onclick: () => { location.hash = '#/train'; } });
  b.append(earIcon(22));
  return b;
}
