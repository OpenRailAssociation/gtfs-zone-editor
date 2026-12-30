import type { Translation } from 'gtfs-zone-web-common/i18n/index';
import type { calendar as en } from '../en/calendar';

/** Service calendar, in German. */
export const calendar: Translation<typeof en> = {
  'svc.weeklyPattern': 'Wochentage',
  'svc.renameNeedsRow':
    'Nur ein Service mit einer Zeile in `calendar.txt` kann umbenannt werden. Wählen Sie einen Wochentag im Kalender, um eine anzulegen.',
  'svc.noCalendarRow':
    'Dieser Service hat keine Zeile in `calendar.txt`, also weder Start- noch Enddatum. Wählen Sie einen Wochentag über den Tagen, um eine anzulegen.',
  'svc.days': 'Verkehrstage',
  'svc.runs': 'Verkehrt: {days}.',
  'svc.runsOn': 'Verkehrt: {days}.',
  'svc.runsEveryDay': 'Verkehrt täglich, {range}.',
  'svc.neverRuns': 'Verkehrt noch an keinem Tag.',
  'svc.notDefined':
    'Verkehrt an keinem Tag: weder `calendar.txt` noch `calendar_dates.txt` definiert {id}.',
  'svc.addedOutside_one':
    '{count} hinzugefügtes Datum liegt vor dem Startdatum oder nach dem Enddatum.',
  'svc.addedOutside_other':
    '{count} hinzugefügte Daten liegen vor dem Startdatum oder nach dem Enddatum.',
  'svc.selectDay':
    'Wählen Sie einen Tag, um ihn hinzuzufügen oder zu entfernen, oder einen Wochentag über den Tagen, um das Wochenmuster zu ändern.',
  'svc.sameAsReference': 'Dieselben Tage wie in der Referenz.',
  'svc.sameDaysOtherRows':
    'Dieselben Tage wie in der Referenz, aber andere Zeilen in `calendar_dates.txt`.',
  'svc.changedDates':
    'Hinzugefügte und entfernte Tage, die von der Referenz abweichen:',
  'svc.weekdaysWere': 'Wochentage vorher:',
  'svc.weekdays': 'Wochentage',
  'svc.weekdayOn': 'Jeden {day} fahren',
  'svc.weekdayOff': 'Nicht mehr jeden {day} fahren',
  'svc.notSet': 'nicht gesetzt',
  'svc.pickStart': 'Wählen Sie den Tag, an dem der Service beginnt.',
  'svc.pickEnd': 'Wählen Sie den Tag, an dem der Service endet.',
  'svc.startAfterEnd':
    'Der Service kann nicht nach seinem Ende beginnen, {date}.',
  'svc.endBeforeStart':
    'Der Service kann nicht vor seinem Beginn enden, {date}.',
  'svc.startLabel': '{id} am {date} beginnen',
  'svc.endLabel': '{id} am {date} beenden',
  'svc.cell.runs': 'Verkehrt',
  'svc.cell.added': 'Zusatz',
  'svc.cell.removed': 'Entfernt',
  'svc.cell.starts': 'Beginn',
  'svc.cell.ends': 'Ende',
  'svc.cell.nowRuns': 'Verkehrt jetzt',
  'svc.cell.nowRunsShort': 'Neu',
  'svc.cell.stopped': 'Verkehrt nicht mehr',
  'svc.cell.stoppedShort': 'Entfällt',
  'svc.say.added': 'Verkehrt, hinzugefügtes Datum',
  'svc.say.removed': 'Verkehrt nicht, entferntes Datum',
  'svc.say.idle': 'Verkehrt nicht',
  'svc.say.beforeStart': 'Vor dem Startdatum',
  'svc.say.afterEnd': 'Nach dem Enddatum',
  'svc.key.runs': 'Verkehrt, nach den Wochentagen',
  'svc.key.runsListed': 'Verkehrt, an einem für diesen Service genannten Datum',
  'svc.key.added':
    'Hinzugefügtes Datum: verkehrt, obwohl die Wochentage es nicht enthalten',
  'svc.key.removed':
    'Entferntes Datum: in den Wochentagen enthalten, verkehrt aber nicht',
  'svc.key.beyond': 'Vor dem Startdatum oder nach dem Enddatum',
  'svc.key.diff': 'Verkehrt gegenüber der Referenz jetzt oder nicht mehr',
  'svc.addDayLabel': '{id} verkehren lassen: {date}',
  'svc.removeDayLabel': '{id} nicht verkehren lassen: {date}',
  'svc.daysFailed': 'Die Tage des Service konnten nicht geändert werden',
  'svc.noWeekdays': 'keine Wochentage',
  'svc.revertWeekdays': 'Wochentage auf die Referenz zurücksetzen',
  'timeline.noData': 'Keine Servicedaten verfügbar',
  'timeline.noDates': 'Keine Datumsangaben verfügbar',
  'timeline.addedOn': 'Hinzugefügt am {date}',
  'timeline.removedOn': 'Entfernt am {date}',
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
    'Kein Service dieses Feeds hat sowohl Fahrten als auch Daten, daher verkehrt noch nichts.',
  'cal.nothingHere':
    'In {period} verkehrt nichts. Die Daten dieses Feeds: {range}.',
  'cal.selectDay':
    'Wählen Sie einen Tag im Kalender, um nur die Services aufzulisten, die dann verkehren.',
  'cal.services': 'Services, {count}',
  'cal.servicesOn': 'Services am {date}, {count}',
  'cal.showAll': 'Alle Services anzeigen',
  'cal.search': 'Services suchen...',
  'cal.colService': 'Service-ID',
  'cal.key.color': 'An Tagen gleicher Farbe verkehren dieselben Services',
  'cal.key.weekdays':
    'Die Farbe zeigt nur die Wochentage: Dieser Feed hat mehr Kombinationen von Services als Farben',
  'cal.key.special':
    'Besonderer Tag: seine Services weichen von den üblichen dieses Wochentags ab',
  'cal.key.none': 'Nichts verkehrt',
  'cal.key.diff':
    'Services, die gegenüber der Referenz jetzt oder nicht mehr verkehren',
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
  'cal.dayNoService': 'An diesem Tag verkehrt kein Service mit Fahrten.',
  'cal.dayOutsideFeed':
    'Dieser Tag liegt außerhalb der Daten dieses Feeds, {range}.',
  'cal.alsoCovered_one':
    '{count} Service ohne Fahrten gilt ebenfalls an diesem Tag.',
  'cal.alsoCovered_other':
    '{count} Services ohne Fahrten gelten ebenfalls an diesem Tag.',
  'cal.usuallyRuns': 'Nichts verkehrt. Üblich ist {name}, mit {services}.',
  'cal.newPeriod': 'Neuer Zeitraum',
  'cal.alsoOn': 'Auch am: {dates}',
  'cal.alsoOnCount': 'Auch an {count} Daten anderer Wochentage',
  'cal.neverRuns': 'Verkehrt nie: keine Daten',
  'cal.notDefined':
    'Verkehrt nie: weder in `calendar.txt` noch in `calendar_dates.txt` definiert',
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
  'cal.holiday.automatic': 'Automatisch ({country})',
  'cal.holiday.automaticNone': 'Automatisch (kein Land gefunden)',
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
  'cal.holiday.for': '{name} (für {date})',
  'cal.holiday.isHoliday': 'Gesetzlicher Feiertag: {name}.',
  'cal.diff.nowRun_one': '{count} Service verkehrt jetzt',
  'cal.diff.nowRun_other': '{count} Services verkehren jetzt',
  'cal.diff.stopped_one': '{count} Service verkehrt nicht mehr',
  'cal.diff.stopped_other': '{count} Services verkehren nicht mehr',
  'cal.diff.nowRunShort_one': '{count} neu',
  'cal.diff.nowRunShort_other': '{count} neu',
  'cal.diff.stoppedShort_one': '{count} entfällt',
  'cal.diff.stoppedShort_other': '{count} entfallen',
  'cal.diff.withoutTrips_one': '{count} Service ohne Fahrten geändert',
  'cal.diff.withoutTrips_other': '{count} Services ohne Fahrten geändert',
  'cal.diff.nowRuns': 'Verkehrt jetzt an diesem Tag',
  'cal.diff.noLongerRuns': 'Verkehrt nicht mehr an diesem Tag',
  'cal.diff.noDays':
    'Verglichen mit {name}: An jedem Tag verkehren dieselben Services.',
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
