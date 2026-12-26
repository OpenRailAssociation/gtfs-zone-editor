import type { Pathways, Stops } from '../types/gtfs-entities';
import type { EditorFeed } from '../feed/editor-feed';
import { renderInlineEntityFields } from '../utils/inline-editable-field';
import { GTFS_TABLES } from '../types/gtfs';
import { ENTITY_REF_BTN, PATHWAY_REF_ROW } from '../utils/entity-references';
import { getStopDisplay, renderOptionLabel } from '../utils/entity-display';
import { pathwayModeLabel } from '../utils/pathway-modes';
import {
  directionArrow,
  directionSwitch,
  pathwayDirection,
} from '../utils/pathway-direction';
import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { pageHeaderEyebrow } from 'gtfs-zone-web-common/ui/breadcrumb-trail';
import { t } from '../i18n/messages';
import { diffBadge, diffHeaderActions } from '../utils/diff-field';
import { deleteButton, entityHeader } from '../utils/entity-header';
import { entityDiff, pageDiffOn } from './page-diff';

export interface PathwayViewDependencies {
  feed: EditorFeed;
  onDeletePathway: (pathway_id: string) => Promise<void>;
}

export class PathwayViewController {
  private dependencies: PathwayViewDependencies;

  constructor(dependencies: PathwayViewDependencies) {
    this.dependencies = dependencies;
  }

  async renderPathwayView(pathway_id: string): Promise<string> {
    console.log(
      '[PathwayViewController] Rendering pathway view for:',
      pathway_id
    );

    try {
      const pathway = await this.getPathwayData(pathway_id);
      if (!pathway) {
        return this.renderError(t('view.pathwayNotFound'));
      }

      const [fromStop, toStop] = await Promise.all([
        this.getStopData(pathway.from_stop_id),
        this.getStopData(pathway.to_stop_id),
      ]);

      const fieldsHtml = await renderInlineEntityFields(
        GTFS_TABLES.PATHWAYS,
        pathway as Record<string, string | number | undefined>,
        pathway_id
      );

      const modeLabel = pathwayModeLabel(Number(pathway.pathway_mode) || 1);
      // The fields above loaded this pathway's diff.
      const entity = pageDiffOn() ? entityDiff('pathways', pathway_id) : null;
      return `
        <div class="p-4 space-y-4">
          <div class="space-y-4">
            ${entityHeader({
              titleHtml: escapeHtml(
                t('view.pathwayTitle', { mode: modeLabel })
              ),
              diffBadge: entity ? diffBadge(entity) : '',
              diffActions: entity
                ? diffHeaderActions(entity, {
                    revert: { table: 'pathways', key: pathway_id },
                  })
                : '',
              remove: deleteButton('delete-pathway-btn', {
                'pathway-id': pathway_id,
              }),
            })}
            <div class="card bg-base-100 shadow-lg">
              <div class="card-body p-4">
                ${this.renderDirection(pathway, fromStop, toStop)}
                <div class="divider my-2"></div>
                <div class="max-w-md">
                  ${fieldsHtml}
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
    } catch (error) {
      console.error(
        '[PathwayViewController] Error rendering pathway view:',
        error
      );
      return this.renderError(t('view.pathwayFailed'));
    }
  }

  /** The map and its lists open one row for both directions of a pathway. */
  private renderDirection(
    pathway: Pathways,
    fromStop: Stops | null,
    toStop: Stops | null
  ): string {
    const { isTwoWay, rows } = pathwayDirection(
      this.dependencies.feed.table('pathways') as Pathways[],
      pathway
    );
    const names = new Map([
      [pathway.from_stop_id, fromStop?.stop_name],
      [pathway.to_stop_id, toStop?.stop_name],
    ]);
    // Inside a station every node can have the name of the station.
    const isNamed = new Set(names.values()).size === names.size;
    const choices = rows.map(({ pathway_id, to_stop_id }) => ({
      pathway_id,
      label: t('view.directionTo', {
        stop: (isNamed && names.get(to_stop_id)) || to_stop_id,
      }),
    }));
    const about = rows.length
      ? t('view.twoWayRows')
      : isTwoWay
        ? t('view.twoWay')
        : t('view.oneWay');
    return `
      ${this.renderEndpoints(pathway, fromStop, toStop, isTwoWay)}
      <p class="text-sm opacity-70">${escapeHtml(about)}</p>
      ${
        choices.length
          ? directionSwitch(choices, pathway.pathway_id, {
              name: t('view.direction'),
              rowClass: PATHWAY_REF_ROW,
            })
          : ''
      }
    `;
  }

  private renderEndpoints(
    pathway: Pathways,
    fromStop: Stops | null,
    toStop: Stops | null,
    isTwoWay: boolean
  ): string {
    const renderCrumb = (
      typeLabel: string,
      stop_id: string,
      stop: Stops | null
    ): string => {
      const stopLabel = stop
        ? escapeHtml(
            renderOptionLabel(
              getStopDisplay(stop as unknown as Record<string, string>)
            )
          )
        : escapeHtml(stop_id);
      return `<button type="button" class="flex flex-col hover:underline text-left ${ENTITY_REF_BTN}" data-stop-id="${escapeHtml(stop_id)}">${pageHeaderEyebrow(typeLabel)}<span class="block leading-tight break-words">${stopLabel}</span></button>`;
    };

    return `
      <div class="flex flex-wrap items-start gap-x-2 gap-y-2 text-sm">
        ${renderCrumb(t('view.from'), pathway.from_stop_id, fromStop)}
        <span class="pt-5">${directionArrow(isTwoWay)}</span>
        ${renderCrumb(t('view.to'), pathway.to_stop_id, toStop)}
      </div>
    `;
  }

  private async getPathwayData(pathway_id: string): Promise<Pathways | null> {
    return this.dependencies.feed.byKey('pathways', pathway_id);
  }

  private async getStopData(stop_id: string): Promise<Stops | null> {
    return this.dependencies.feed.byKey('stops', stop_id);
  }

  addEventListeners(container: HTMLElement): void {
    // Delete pathway button
    container.querySelectorAll('.delete-pathway-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pathway_id = btn.getAttribute('data-pathway-id');
        if (pathway_id) {
          await this.dependencies.onDeletePathway(pathway_id);
        }
      });
    });
  }

  private renderError(message: string): string {
    return `
      <div class="alert alert-error m-4">
        <span>${message}</span>
      </div>
    `;
  }
}
