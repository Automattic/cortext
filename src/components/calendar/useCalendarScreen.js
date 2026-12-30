import { useMemo, useState } from '@wordpress/element';
import { getSettings } from '@wordpress/date';

import { siteToday } from '../../utils/siteDay';
import { CALENDAR_SCALES } from '../dataViewAdapter';
import { calendarWeeks } from './calendarGrid';

/**
 * The days a calendar has on screen. They aren't part of the view: it opens on
 * today. Whoever loads the rows keeps them, to ask only for the ones on those
 * days.
 *
 * @param {Object} layout    The calendar's saved settings.
 * @param {string} [viewKey] The view on screen: another one opens on today.
 * @return {{anchor: string, setAnchor: Function, scale: string, weeks: string[][], first: string, last: string}} The
 *         day the calendar is around, its scale, its weeks, and the first and
 *         the last day they hold.
 */
export default function useCalendarScreen( layout, viewKey ) {
	const [ state, setState ] = useState( () => ( {
		viewKey,
		anchor: siteToday(),
	} ) );
	const current =
		state.viewKey === viewKey ? state : { viewKey, anchor: siteToday() };
	if ( current !== state ) {
		setState( current );
	}
	const { anchor } = current;
	const scale = CALENDAR_SCALES.includes( layout?.scale )
		? layout.scale
		: CALENDAR_SCALES[ 0 ];
	const weekStartsOn = getSettings()?.l10n?.startOfWeek ?? 0;

	return useMemo( () => {
		const weeks = calendarWeeks( anchor, scale, weekStartsOn );
		return {
			anchor,
			setAnchor: ( day ) => setState( { viewKey, anchor: day } ),
			scale,
			weeks,
			first: weeks[ 0 ][ 0 ],
			last: weeks[ weeks.length - 1 ][ 6 ],
		};
	}, [ anchor, scale, weekStartsOn, viewKey ] );
}
