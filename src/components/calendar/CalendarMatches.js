import { speak } from '@wordpress/a11y';
import { Button } from '@wordpress/components';
import { useEffect } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import { formatDay } from '../../utils/siteDay';

// Said over the days when a search or a filter leaves none of them with a
// document: where the documents it found are, or that it found none.
// `elsewhere` comes from the rows endpoint: how many have a date (`total`), the
// `day` of the nearest, and whether all are in its month (`is_one_month`).
// `onGo` gets the day of the nearest one, and `onShowUndated` opens the list
// of the ones without a date, when it found no others.
export default function CalendarMatches( {
	elsewhere,
	undatedCount,
	onGo,
	onShowUndated,
} ) {
	const { total, day, is_one_month: isOneMonth } = elsewhere;
	let text = __( 'No results', 'cortext' );
	let onClick = null;
	if ( day ) {
		/* translators: PHP date format for the month a calendar shows */
		const month = formatDay( __( 'F Y', 'cortext' ), day );
		text = isOneMonth
			? sprintf(
					/* translators: 1: number of documents, 2: a month, like “December 2026” */
					_n(
						'%1$d match in %2$s',
						'%1$d matches in %2$s',
						total,
						'cortext'
					),
					total,
					month
			  )
			: sprintf(
					/* translators: 1: number of documents, always more than one, 2: a month, like “December 2026” */
					_n(
						'%1$d match, the nearest in %2$s',
						'%1$d matches, the nearest in %2$s',
						total,
						'cortext'
					),
					total,
					month
			  );
		onClick = () => onGo( day );
	} else if ( undatedCount > 0 ) {
		text = sprintf(
			/* translators: %d: number of documents */
			_n(
				'%d match without a date',
				'%d matches without a date',
				undatedCount,
				'cortext'
			),
			undatedCount
		);
		onClick = onShowUndated;
	}
	useEffect( () => speak( text ), [ text ] );

	return (
		<div className="cortext-calendar__matches">
			{ onClick ? (
				<Button variant="link" onClick={ onClick }>
					{ text }
				</Button>
			) : (
				text
			) }
		</div>
	);
}
