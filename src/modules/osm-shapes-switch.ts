/**
 * The switch for the OSM shapes, beside the Map / Layers / Graph switch of an
 * open station.
 */

import { CONFIG } from '../config';
import { t } from '../i18n/messages';

interface SwitchState {
  /** False without an open station. */
  isShown: boolean;
  isOn: boolean;
  /** What is around the station is loaded, and there is nothing. */
  isNone: boolean;
  /** The graph has no places to draw a shape at. */
  isGraph: boolean;
}

export class OsmShapesSwitch {
  /** Has the tooltip, which a disabled button would not show. */
  private readonly root = document.createElement('span');
  // Not a checkbox: with the focus on an input the app's shortcuts, undo among
  // them, are off.
  private readonly button = document.createElement('button');
  private readonly toggle = document.createElement('span');
  private readonly label = document.createElement('span');

  constructor(bar: HTMLElement, onToggle: () => void) {
    const { root, button, toggle, label } = this;
    root.id = 'osm-shapes-switch';
    button.type = 'button';
    button.className = 'btn btn-sm shadow-lg';
    button.setAttribute('role', 'switch');
    toggle.className = 'toggle toggle-xs pointer-events-none';
    toggle.setAttribute('aria-hidden', 'true');
    button.append(toggle, label);
    button.addEventListener('click', onToggle);
    root.append(button);
    bar.append(root);
  }

  show({ isShown, isOn, isNone, isGraph }: SwitchState): void {
    const { root, button, toggle, label } = this;
    root.classList.toggle('hidden', !isShown);
    root.title = t(isGraph ? 'osm.notInGraph' : 'osm.switchTitle', {
      host: new URL(CONFIG.STATIONS_DATA).host,
    });
    button.disabled = isGraph;
    for (const element of [button, toggle]) {
      element.setAttribute('aria-checked', String(isOn));
    }
    label.textContent = t(isNone ? 'osm.none' : 'osm.switch');
  }
}
