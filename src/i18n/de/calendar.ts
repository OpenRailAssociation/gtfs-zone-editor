import type { Translation } from 'gtfs-zone-web-common/i18n/index';
import type { calendar as en } from '../en/calendar';

/** Service calendar, in German. */
export const calendar: Translation<typeof en> = {
  'svc.weeklyPattern': 'Wochentage',
  'svc.renameNeedsRow':
    'Nur ein Service mit einer Zeile in `calendar.txt` kann umbenannt werden. Wählen Sie einen Wochentag im Kalender, um eine anzulegen.',
  'svc.noCalendarRow':
    'Dieser Service hat keine Zeile in `calendar.txt`, also weder Start- noch Enddatum. Wählen Sie einen Wochentag über den Tagen, um eine anzulegen.',
  'svc.days': 'Kalender',
  'svc.runs': 'Aktiv: {days}.',
  'svc.runsOn': 'Aktiv: {days}.',
  'svc.runsEveryDay': 'Täglich aktiv, {range}.',
  'svc.neverRuns': 'Noch keine aktiven Tage.',
  'svc.notDefined':
    'Keine aktiven Tage: weder `calendar.txt` noch `calendar_dates.txt` definiert {id}.',
  'svc.addedOutside_one':
    '{count} hinzugefügtes Datum liegt vor dem Startdatum oder nach dem Enddatum.',
  'svc.addedOutside_other':
    '{count} hinzugefügte Daten liegen vor dem Startdatum oder nach dem Enddatum.',
  'svc.selectDay':
    'Wählen Sie einen Tag, um den Service hinzuzufügen oder zu entfernen, oder einen Wochentag über den Tagen, um das Wochenmuster zu ändern.',
  'svc.sameAsReference': 'Dieselben Tage wie in der Referenz.',
  'svc.sameDaysOtherRows':
    'Dieselben Tage wie in der Referenz, aber andere Zeilen in `calendar_dates.txt`.',
  'svc.changedDates':
    'Hinzugefügte und entfernte Tage, die von der Referenz abweichen:',
  'svc.weekdaysWere': 'Wochentage vorher:',
  'svc.weekdays': 'Wochentage',
  'svc.weekdayOn': 'Jeden {day} aktiv setzen',
  'svc.weekdayOff': 'Jeden {day} inaktiv setzen',
  'svc.changeStart': 'Startdatum ändern',
  'svc.changeEnd': 'Enddatum ändern',
  'svc.clickAdd': 'Klicken, um den Service hinzuzufügen',
  'svc.clickRemove': 'Klicken, um den Service zu entfernen',
  'svc.notSet': 'nicht gesetzt',
  'svc.pickStart': 'Wählen Sie das Startdatum.',
  'svc.pickEnd': 'Wählen Sie das Enddatum.',
  'svc.startAfterEnd':
    'Das Startdatum kann nicht nach dem Enddatum liegen, {date}.',
  'svc.endBeforeStart':
    'Das Enddatum kann nicht vor dem Startdatum liegen, {date}.',
  'svc.startLabel': 'Startdatum von {id} ändern: {date}',
  'svc.endLabel': 'Enddatum von {id} ändern: {date}',
  'svc.cell.runs': 'Aktiv',
  'svc.cell.added': 'Service hinzugefügt',
  'svc.cell.removed': 'Service entfernt',
  'svc.cell.starts': 'Startdatum',
  'svc.cell.ends': 'Enddatum',
  'svc.cell.nowRuns': 'Jetzt aktiv',
  'svc.cell.nowRunsShort': 'Neu',
  'svc.cell.stopped': 'Nicht mehr aktiv',
  'svc.cell.stoppedShort': 'Entfällt',
  'svc.say.added': 'Aktiv, Service hinzugefügt',
  'svc.say.removed': 'Inaktiv, Service entfernt',
  'svc.say.idle': 'Inaktiv',
  'svc.say.beforeStart': 'Vor dem Startdatum',
  'svc.say.afterEnd': 'Nach dem Enddatum',
  'svc.key.runs': 'Aktiv, nach den Wochentagen',
  'svc.key.runsListed': 'Aktiv, an einem für diesen Service genannten Datum',
  'svc.key.added':
    'Service hinzugefügt: aktiv, obwohl die Wochentage den Tag nicht enthalten',
  'svc.key.removed':
    'Service entfernt: in den Wochentagen enthalten, aber inaktiv',
  'svc.key.beyond': 'Vor dem Startdatum oder nach dem Enddatum',
  'svc.key.diff': 'Gegenüber der Referenz jetzt oder nicht mehr aktiv',
  'svc.addDayLabel': 'Service {id} hinzufügen: {date}',
  'svc.removeDayLabel': 'Service {id} entfernen: {date}',
  'svc.daysFailed': 'Die Tage des Service konnten nicht geändert werden',
  'svc.noWeekdays': 'keine Wochentage',
  'svc.revertWeekdays': 'Wochentage auf die Referenz zurücksetzen',
  'timeline.noData': 'Keine Servicedaten verfügbar',
  'timeline.noDates': 'Keine Datumsangaben verfügbar',
  'timeline.addedOn': 'Service hinzugefügt am {date}',
  'timeline.removedOn': 'Service entfernt am {date}',
  'timeline.editService': 'Service {id} bearbeiten',
  'timeline.clickRow': 'Klicken Sie auf die Zeile, um den Service zu öffnen',
  'timeline.truncated':
    'Der Zeitraum ist länger als 3 Jahre: Die Anzeige ist gekürzt.',
  'timeline.hint':
    'Wählen Sie einen Service, um seine Fahrpläne anzuzeigen, oder bearbeiten Sie den Service selbst über den Stift.',
  'timeline.trips': 'Fahrten',
  'cal.title': 'Servicekalender',
  'cal.year': 'Jahr',
  'cal.today': 'Heute',
  'cal.previousMonth': 'Vorheriger Monat',
  'cal.nextMonth': 'Nächster Monat',
  'cal.openCalendar': 'Kalender öffnen',
  'cal.goTo': 'Zu {period}',
  'cal.feedStarts': 'Feed beginnt',
  'cal.feedEnds': 'Feed endet',
  'cal.outsideFeed': 'außerhalb der Daten dieses Feeds',
  'cal.noService': 'Kein Service',
  'cal.noDates':
    'Kein Service dieses Feeds hat sowohl Fahrten als auch Daten, daher ist noch keiner aktiv.',
  'cal.nothingHere':
    'In {period} ist kein Service aktiv. Die Daten dieses Feeds: {range}.',
  'cal.selectDay':
    'Wählen Sie einen Tag im Kalender, um nur die dann aktiven Services aufzulisten.',
  'cal.services': 'Services, {count}',
  'cal.servicesOn': 'Services am {date}, {count}',
  'cal.showAll': 'Alle Services anzeigen',
  'cal.search': 'Services suchen...',
  'cal.colService': 'Service-ID',
  'cal.key.color': 'An Tagen gleicher Farbe sind dieselben Services aktiv',
  'cal.key.weekdays':
    'Die Farbe zeigt nur die Wochentage: Dieser Feed hat mehr Kombinationen von Services als Farben',
  'cal.key.special':
    'Besonderer Tag: seine Services weichen von den üblichen dieses Wochentags ab',
  'cal.key.none': 'Kein aktiver Service',
  'cal.key.diff':
    'Services, die gegenüber der Referenz jetzt oder nicht mehr aktiv sind',
  'cal.everyDay': 'täglich',
  'cal.weekdayRange': '{from} bis {to}',
  'cal.nth1': 'erster {weekday} im Monat',
  'cal.nth2': 'zweiter {weekday} im Monat',
  'cal.nth3': 'dritter {weekday} im Monat',
  'cal.nth4': 'vierter {weekday} im Monat',
  'cal.nth5': 'fünfter {weekday} im Monat',
  'cal.withService': 'mit {id}',
  'cal.withoutService': 'ohne {id}',
  'cal.dates_one': '{count} Datum',
  'cal.dates_other': '{count} Daten',
  'cal.sameAs': 'Wie {name}',
  'cal.specialDay': 'Besonderer Tag',
  'cal.servicesOff_one': '{count} Service weniger',
  'cal.servicesOff_other': '{count} Services weniger',
  'cal.servicesAdded_one': '{count} Service mehr',
  'cal.servicesAdded_other': '{count} Services mehr',
  'cal.off_one': '{count} weniger',
  'cal.off_other': '{count} weniger',
  'cal.added_one': '{count} mehr',
  'cal.added_other': '{count} mehr',
  'cal.comparedWith': 'Verglichen mit {name}',
  'cal.dayNoService': 'An diesem Tag ist kein Service mit Fahrten aktiv.',
  'cal.dayOutsideFeed':
    'Dieser Tag liegt außerhalb der Daten dieses Feeds, {range}.',
  'cal.alsoCovered_one':
    '{count} Service ohne Fahrten gilt ebenfalls an diesem Tag.',
  'cal.alsoCovered_other':
    '{count} Services ohne Fahrten gelten ebenfalls an diesem Tag.',
  'cal.usuallyRuns':
    'Kein Service ist aktiv. Üblich ist {name}, mit {services}.',
  'cal.newPeriod': 'Neuer Zeitraum',
  'cal.alsoOn': 'Auch am: {dates}',
  'cal.alsoOnCount': 'Auch an {count} Daten anderer Wochentage',
  'cal.neverRuns': 'Nie aktiv: keine Daten',
  'cal.notDefined':
    'Nie aktiv: weder in `calendar.txt` noch in `calendar_dates.txt` definiert',
  'cal.routes_one': 'Linie {routes}',
  'cal.routes_other': 'Linien {routes}',
  'cal.moreRoutes': '{count} weitere',
  'cal.noTrips': 'Keine Fahrt nutzt ihn',
  'cal.holiday.loading': 'Feiertage werden geladen...',
  'cal.holiday.failed':
    'Die Feiertage konnten nicht geladen werden. Der Kalender ist auch ohne sie vollständig.',
  'cal.holiday.retry': 'Erneut versuchen',
  'cal.holiday.notSaved':
    'Die Feiertagsregion konnte nicht gespeichert werden.',
  'cal.holiday.fromZone':
    'Gesetzliche Feiertage: {region}, das Land der Zeitzone {zone}.',
  'cal.holiday.chosen':
    'Gesetzliche Feiertage: {region}, für diesen Feed gewählt.',
  'cal.holiday.sharedZone':
    'Die Zeitzone {zone} gilt in {countries}, daher ließ sich das Land nicht bestimmen. Wählen Sie es, um seine Feiertage zu sehen.',
  'cal.holiday.unknownZone':
    'Das Land ließ sich aus der Zeitzone {zone} nicht bestimmen. Wählen Sie es, um seine Feiertage zu sehen.',
  'cal.holiday.noZone':
    'Der Betreiber hat keine Zeitzone, daher ließ sich das Land nicht bestimmen. Wählen Sie es, um seine Feiertage zu sehen.',
  'cal.holiday.country': 'Land',
  'cal.holiday.chooseCountry': 'Land wählen',
  'cal.holiday.state': 'Bundesland oder Provinz',
  'cal.holiday.wholeCountry': 'Ganzes Land',
  'cal.holiday.allStates':
    'Feiertage, die nur einzelne Bundesländer oder Provinzen haben, sind mit deren Namen enthalten.',
  'cal.holiday.inStates': '{name} ({states})',
  'cal.holiday.stateCount_one': '{count} Bundesland oder Provinz',
  'cal.holiday.stateCount_other': '{count} Bundesländer oder Provinzen',
  'cal.holiday.countryFirst': 'Wählen Sie zuerst ein Land',
  'cal.holiday.noStates':
    'Für dieses Land sind keine eigenen Feiertage nach Bundesland oder Provinz bekannt',
  'cal.holiday.followZone': 'Zeitzone verwenden',
  'cal.holiday.for': '{name} (für {date})',
  'cal.holiday.isHoliday': 'Gesetzlicher Feiertag: {name}.',
  'cal.diff.nowRun_one': '{count} Service jetzt aktiv',
  'cal.diff.nowRun_other': '{count} Services jetzt aktiv',
  'cal.diff.stopped_one': '{count} Service nicht mehr aktiv',
  'cal.diff.stopped_other': '{count} Services nicht mehr aktiv',
  'cal.diff.nowRunShort_one': '{count} neu',
  'cal.diff.nowRunShort_other': '{count} neu',
  'cal.diff.stoppedShort_one': '{count} entfällt',
  'cal.diff.stoppedShort_other': '{count} entfallen',
  'cal.diff.withoutTrips_one': '{count} Service ohne Fahrten geändert',
  'cal.diff.withoutTrips_other': '{count} Services ohne Fahrten geändert',
  'cal.diff.nowRuns': 'Jetzt aktiv an diesem Tag',
  'cal.diff.noLongerRuns': 'Nicht mehr aktiv an diesem Tag',
  'cal.diff.noDays':
    'Verglichen mit {name}: An jedem Tag sind dieselben Services aktiv.',
  'cal.diff.days_one':
    'Verglichen mit {name}: Die Services von {count} Tag haben sich geändert, {range}.',
  'cal.diff.days_other':
    'Verglichen mit {name}: Die Services von {count} Tagen haben sich geändert, {range}.',
  'cal.diff.daysHere': '{count} in {period}.',
  'cal.diff.previous': 'Vorherige Änderung',
  'cal.diff.next': 'Nächste Änderung',
  'newSvc.title': 'Neuer Service',
  'newSvc.idHasExceptions':
    '`calendar_dates` enthält bereits Ausnahmen für den Service „{id}“',
  'newSvc.needsDates': 'Ein Service braucht ein Start- und ein Enddatum.',
  'newSvc.endBeforeStart': 'Das Enddatum liegt vor dem Startdatum.',
  'newSvc.created': 'Service {id} angelegt',
};
