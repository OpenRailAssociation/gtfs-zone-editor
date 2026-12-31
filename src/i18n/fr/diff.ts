import type { Translation } from 'gtfs-zone-web-common/i18n/index';
import type { diff as en } from '../en/diff';

/** Diff mode: its navbar button, sidebar banner and load errors, in French. */
export const diff: Translation<typeof en> = {
  'diff.button': 'Diff',
  'diff.buttonTitle': "Montrer ce qui a changé depuis l'import",
  'diff.buttonTitleOn': 'Quitter le mode diff',
  'diff.sessionDisabled':
    "Cette session n'enregistre rien, il n'y a donc pas d'import avec lequel comparer",
  'diff.comparingWith': 'Comparaison avec {name}',
  'diff.referenceImport': "le flux tel qu'importé",
  'diff.loading': 'Chargement du flux de référence...',
  'diff.labels': 'Libellés',
  'diff.labelsTitle':
    'Nommer les arrêts, tracés et courses modifiés sur la carte',
  'diff.compareWith': 'Comparer avec...',
  'diff.compareWithTitle':
    'Comparer avec un autre flux : un flux enregistré, un flux du catalogue, une URL ou un fichier',
  'diff.backToImport': "Revenir à l'import",
  'diff.loadingReference': 'Préparation de {name} pour la comparaison...',
  'diff.added_one': '{count} ajouté',
  'diff.added_other': '{count} ajoutés',
  'diff.changed_one': '{count} modifié',
  'diff.changed_other': '{count} modifiés',
  'diff.removed_one': '{count} supprimé',
  'diff.removed_other': '{count} supprimés',
  'diff.movedTo': 'Déplacé vers {name}',
  'diff.formatting_one': '{count} de mise en forme seulement',
  'diff.formatting_other': '{count} de mise en forme seulement',
  'diff.noChanges': 'Aucun changement',
  'diff.exit': 'Quitter',
  'diff.outOfMemory':
    "Le flux de référence ne tient pas dans la mémoire du navigateur. Fermez d'autres onglets et réessayez.",
  'diff.importNotKept':
    "Ce flux a été enregistré par une version antérieure, qui ne l'a pas conservé tel qu'il a été importé. Choisissez un flux auquel le comparer, par exemple le fichier d'origine.",
  'diff.loadFailed': 'Impossible de charger le flux de référence : {message}',
  'diff.mapRemoved.stops':
    "L'arrêt {id} a été supprimé. Il n'existe que dans le flux de référence.",
  'diff.mapRemoved.shapes':
    "Le tracé {id} a été supprimé. Il n'existe que dans le flux de référence.",
  'diff.mapRemoved.trips':
    "Le voyage {id} a été supprimé. Il n'existe que dans le flux de référence.",
  'diff.shapeRows': 'Points modifiés',
  'diff.shapeRowsAdded': '{count} ajoutés',
  'diff.shapeRowsRemoved': '{count} supprimés',
  'diff.shapeRowsChanged': '{count} modifiés',
  'diff.shapeRowsFormatting': '{count} mise en forme seulement',
  'diff.removedPage.note':
    "Supprimé : cette ligne n'existe que dans le flux de référence. Ses valeurs de `{file}` sont affichées telles qu'elles étaient.",
  'diff.removedPage.diffOff':
    "Cette ligne a été supprimée de `{file}`. Activez le mode diff pour la voir telle qu'elle était dans le flux de référence.",
  'diff.removedPage.turnOn': 'Activer le mode diff',
  'diff.removedPage.backInLive':
    "Cette ligne est de nouveau dans `{file}`, elle n'est donc plus supprimée.",
  'diff.removedPage.openLive': 'Ouvrir sa page',
  'diff.removedPage.rows_one': '{count} ligne',
  'diff.removedPage.rows_other': '{count} lignes',
  'diff.removedPage.moreRows': '{shown} lignes affichées sur {total}',
  'diff.removedPage.featureNote':
    "Supprimée : cette zone n'existe que dans le flux de référence. Son entité de `{file}` est affichée telle qu'elle était.",
  'diff.zone.geometryChanged': 'La géométrie diffère de la référence',
  'diff.zone.geometryPoints_one': '{type}, {count} point',
  'diff.zone.geometryPoints_other': '{type}, {count} points',
  'diff.zone.noGeometry': 'aucune géométrie',
  'diff.zone.otherChanges': 'Autres différences',
  'diff.serviceDates.title': 'Calendrier, comparé à la référence',
  'diff.serviceDates.runs_one': '{count} jour désormais actif',
  'diff.serviceDates.runs_other': '{count} jours désormais actifs',
  'diff.serviceDates.stopped_one': "{count} jour n'est plus actif",
  'diff.serviceDates.stopped_other': '{count} jours ne sont plus actifs',
  'diff.serviceDates.runsOn': 'Désormais actif, pas dans la référence : {date}',
  'diff.serviceDates.stoppedOn':
    'Actif dans la référence, plus maintenant : {date}',
  'diff.fieldChanged': 'Modifié par rapport à la référence',
  'diff.fieldFormatting':
    'Mise en forme seulement : la valeur se lit de la même façon',
  'diff.fieldColumnAdded': "Colonne ajoutée : la référence n'y a aucune valeur",
  'diff.fieldColumnRemoved':
    'Colonne supprimée : seule la référence y a des valeurs',
  'diff.fieldAdded': 'Ajouté',
  'diff.fieldRemoved': 'Supprimé',
  'diff.movedOut': 'Déplacé, il n’a plus de parent',
  'diff.fieldOldValue': 'Valeur de référence',
  'diff.fieldWasEmpty': 'vide',
  'diff.fieldRenamedFrom': 'renommé depuis',
  'diff.badgeAdded': 'Ajouté',
  'diff.badgeChanged': 'Modifié',
  'diff.badgeFormatting': 'Mise en forme seulement',
  'diff.badgeRenamed': 'Renommé depuis {id}',
  'diff.badgeRemoved': 'Supprimé',
  'diff.revertField': 'Rétablir `{field}` à la valeur de référence',
  'diff.revertLocation':
    'Rétablir la position (`stop_lat` et `stop_lon`) à la valeur de référence',
  'diff.revertRow': 'Rétablir cette ligne à la référence',
  'diff.restoreRow': 'Restaurer cette ligne supprimée',
  'diff.removeAddedRow': 'Retirer cette ligne ajoutée',
  'diff.restoreMember': 'Restaurer {value}',
  'diff.revertShape': 'Rétablir tout ce tracé à la référence',
  'diff.removeAddedShape': 'Retirer ce tracé ajouté',
  'diff.revertParentsText':
    'Les valeurs rétablies pointent vers des lignes supprimées. Elles sont restaurées aussi, dans la même étape d’annulation :',
  'diff.revertParentsApply_one': 'Rétablir et restaurer {count} ligne',
  'diff.revertParentsApply_other': 'Rétablir et restaurer {count} lignes',
  'diff.revertAll': 'Tout rétablir',
  'diff.renameBack': 'Renommer de nouveau en {id}',
  'diff.renameBackShort': 'Annuler le renommage',
  'diff.revertAllTitle':
    'Rétablir toutes les modifications de cet élément à la référence',
  'diff.restore': 'Restaurer',
  'diff.restoreTitle': 'Restaurer cet élément depuis la référence',
  'diff.restoreWithChildren_one':
    'Restaurer avec {count} ligne supprimée qui y renvoie',
  'diff.restoreWithChildren_other':
    'Restaurer avec {count} lignes supprimées qui y renvoient',
  'diff.revert.row': 'Rétablir {key} dans `{file}`',
  'diff.revert.fields': 'Rétablir `{fields}` de {key} dans `{file}`',
  'diff.revert.rows_one': 'Rétablir {count} ligne de {key} dans `{file}`',
  'diff.revert.rows_other': 'Rétablir {count} lignes de {key} dans `{file}`',
  'diff.revert.restore': 'Restaurer {key} dans `{file}`',
  'diff.revert.remove': 'Retirer {key} de `{file}`',
  'diff.revert.rename': 'Renommer {from} en {to} dans `{file}`',
  'diff.revert.renameTaken':
    'Impossible de renommer {from} en {to} : `{file}` contient déjà {to}',
  'shortcut.diff': 'Activer ou désactiver le mode diff',
};
