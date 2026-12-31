import type { Translation } from 'gtfs-zone-web-common/i18n/index';
import type { diff as en } from '../en/diff';

/** Diff mode: its navbar button, sidebar banner and load errors, in German. */
export const diff: Translation<typeof en> = {
  'diff.button': 'Diff',
  'diff.buttonTitle': 'Zeigen, was sich seit dem Import geändert hat',
  'diff.buttonTitleOn': 'Diff-Modus verlassen',
  'diff.sessionDisabled':
    'Diese Sitzung speichert nichts, daher gibt es keinen Import zum Vergleichen',
  'diff.comparingWith': 'Vergleich mit {name}',
  'diff.referenceImport': 'dem Feed wie importiert',
  'diff.loading': 'Referenz-Feed wird geladen...',
  'diff.labels': 'Beschriftungen',
  'diff.labelsTitle':
    'Geänderte Haltestellen, Linienverläufe und Fahrten auf der Karte benennen',
  'diff.compareWith': 'Vergleichen mit...',
  'diff.compareWithTitle':
    'Mit einem anderen Feed vergleichen: einem gespeicherten Feed, einem Katalog-Feed, einer URL oder einer Datei',
  'diff.backToImport': 'Zurück zum Import',
  'diff.loadingReference': '{name} wird für den Vergleich vorbereitet...',
  'diff.added_one': '{count} hinzugefügt',
  'diff.added_other': '{count} hinzugefügt',
  'diff.changed_one': '{count} geändert',
  'diff.changed_other': '{count} geändert',
  'diff.removed_one': '{count} entfernt',
  'diff.removed_other': '{count} entfernt',
  'diff.movedTo': 'Verschoben zu {name}',
  'diff.formatting_one': '{count} nur Formatierung',
  'diff.formatting_other': '{count} nur Formatierung',
  'diff.noChanges': 'Keine Änderungen',
  'diff.exit': 'Beenden',
  'diff.outOfMemory':
    'Der Referenz-Feed passt nicht in den Speicher des Browsers. Schließen Sie andere Tabs und versuchen Sie es erneut.',
  'diff.importNotKept':
    'Dieser Feed wurde von einer früheren Version gespeichert, die ihn nicht so aufbewahrt hat, wie er importiert wurde. Wählen Sie einen Feed zum Vergleichen, zum Beispiel die Originaldatei.',
  'diff.loadFailed': 'Der Referenz-Feed konnte nicht geladen werden: {message}',
  'diff.mapRemoved.stops':
    'Haltestelle {id} wurde entfernt. Sie ist nur im Referenz-Feed vorhanden.',
  'diff.mapRemoved.shapes':
    'Linienverlauf {id} wurde entfernt. Er ist nur im Referenz-Feed vorhanden.',
  'diff.mapRemoved.trips':
    'Fahrt {id} wurde entfernt. Sie ist nur im Referenz-Feed vorhanden.',
  'diff.shapeRows': 'Punktänderungen',
  'diff.shapeRowsAdded': '{count} hinzugefügt',
  'diff.shapeRowsRemoved': '{count} entfernt',
  'diff.shapeRowsChanged': '{count} geändert',
  'diff.shapeRowsFormatting': '{count} nur Formatierung',
  'diff.removedPage.note':
    'Entfernt: Diese Zeile gibt es nur im Referenz-Feed. Ihre Werte aus `{file}` werden so gezeigt, wie sie waren.',
  'diff.removedPage.diffOff':
    'Diese Zeile wurde aus `{file}` entfernt. Schalten Sie den Diff-Modus ein, um sie so zu sehen, wie sie im Referenz-Feed war.',
  'diff.removedPage.turnOn': 'Diff-Modus einschalten',
  'diff.removedPage.backInLive':
    'Diese Zeile ist wieder in `{file}`, sie ist also nicht mehr entfernt.',
  'diff.removedPage.openLive': 'Seite öffnen',
  'diff.removedPage.rows_one': '{count} Zeile',
  'diff.removedPage.rows_other': '{count} Zeilen',
  'diff.removedPage.moreRows': '{shown} von {total} Zeilen angezeigt',
  'diff.removedPage.featureNote':
    'Entfernt: Diese Zone gibt es nur im Referenz-Feed. Ihr Feature aus `{file}` wird so gezeigt, wie es war.',
  'diff.zone.geometryChanged': 'Die Geometrie weicht von der Referenz ab',
  'diff.zone.geometryPoints_one': '{type}, {count} Punkt',
  'diff.zone.geometryPoints_other': '{type}, {count} Punkte',
  'diff.zone.noGeometry': 'keine Geometrie',
  'diff.zone.otherChanges': 'Weitere Unterschiede',
  'diff.serviceDates.title': 'Kalender im Vergleich zur Referenz',
  'diff.serviceDates.runs_one': '{count} Tag jetzt aktiv',
  'diff.serviceDates.runs_other': '{count} Tage jetzt aktiv',
  'diff.serviceDates.stopped_one': '{count} Tag nicht mehr aktiv',
  'diff.serviceDates.stopped_other': '{count} Tage nicht mehr aktiv',
  'diff.serviceDates.runsOn': 'Jetzt aktiv, nicht in der Referenz: {date}',
  'diff.serviceDates.stoppedOn':
    'In der Referenz aktiv, jetzt nicht mehr: {date}',
  'diff.fieldChanged': 'Gegenüber der Referenz geändert',
  'diff.fieldFormatting': 'Nur Formatierung: der Wert bedeutet dasselbe',
  'diff.fieldColumnAdded':
    'Spalte hinzugefügt: die Referenz hat darin keine Werte',
  'diff.fieldColumnRemoved':
    'Spalte entfernt: nur die Referenz hat darin Werte',
  'diff.fieldAdded': 'Hinzugefügt',
  'diff.fieldRemoved': 'Entfernt',
  'diff.movedOut': 'Verschoben, ohne übergeordneten Halt',
  'diff.fieldOldValue': 'Referenzwert',
  'diff.fieldWasEmpty': 'leer',
  'diff.fieldRenamedFrom': 'umbenannt von',
  'diff.badgeAdded': 'Hinzugefügt',
  'diff.badgeChanged': 'Geändert',
  'diff.badgeFormatting': 'Nur Formatierung',
  'diff.badgeRenamed': 'Umbenannt von {id}',
  'diff.badgeRemoved': 'Entfernt',
  'diff.revertField': '`{field}` auf den Referenzwert zurücksetzen',
  'diff.revertLocation':
    'Position (`stop_lat` und `stop_lon`) auf den Referenzwert zurücksetzen',
  'diff.revertRow': 'Diese Zeile auf die Referenz zurücksetzen',
  'diff.restoreRow': 'Diese entfernte Zeile wiederherstellen',
  'diff.removeAddedRow': 'Diese hinzugefügte Zeile entfernen',
  'diff.restoreMember': '{value} wiederherstellen',
  'diff.revertShape':
    'Diesen ganzen Linienverlauf auf die Referenz zurücksetzen',
  'diff.removeAddedShape': 'Diesen hinzugefügten Linienverlauf entfernen',
  'diff.revertParentsText':
    'Die zurückgesetzten Werte verweisen auf entfernte Zeilen. Diese werden im selben Rückgängig-Schritt ebenfalls wiederhergestellt:',
  'diff.revertParentsApply_one':
    'Zurücksetzen und {count} Zeile wiederherstellen',
  'diff.revertParentsApply_other':
    'Zurücksetzen und {count} Zeilen wiederherstellen',
  'diff.revertAll': 'Alles zurücksetzen',
  'diff.renameBack': 'Zurück in {id} umbenennen',
  'diff.renameBackShort': 'Umbenennung zurücksetzen',
  'diff.revertAllTitle':
    'Alle Änderungen dieses Elements auf die Referenz zurücksetzen',
  'diff.restore': 'Wiederherstellen',
  'diff.restoreTitle': 'Dieses Element aus der Referenz wiederherstellen',
  'diff.restoreWithChildren_one':
    'Mit {count} entfernten Zeile wiederherstellen, die darauf verweist',
  'diff.restoreWithChildren_other':
    'Mit {count} entfernten Zeilen wiederherstellen, die darauf verweisen',
  'diff.revert.row': '{key} in `{file}` zurücksetzen',
  'diff.revert.fields': '`{fields}` von {key} in `{file}` zurücksetzen',
  'diff.revert.rows_one': '{count} Zeile von {key} in `{file}` zurücksetzen',
  'diff.revert.rows_other': '{count} Zeilen von {key} in `{file}` zurücksetzen',
  'diff.revert.restore': '{key} in `{file}` wiederherstellen',
  'diff.revert.remove': '{key} aus `{file}` entfernen',
  'diff.revert.rename': '{from} in `{file}` wieder in {to} umbenennen',
  'diff.revert.renameTaken':
    '{from} kann nicht wieder in {to} umbenannt werden: `{file}` hat bereits {to}',
  'shortcut.diff': 'Diff-Modus ein- oder ausschalten',
};
