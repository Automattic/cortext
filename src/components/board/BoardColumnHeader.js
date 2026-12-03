import { _n, sprintf } from '@wordpress/i18n';

import Chip from '../fields/Chip';

function ColumnHeading( { column } ) {
	if ( column.value === null ) {
		return (
			<span className="cortext-board__column-label">
				{ column.label }
			</span>
		);
	}
	return (
		<Chip
			label={ column.label }
			color={ column.color }
			group={ column.group }
			statusIcon={ column.statusIcon }
		/>
	);
}

// A board column's name, as its option's chip, and how many cards it holds.
export default function BoardColumnHeader( { column } ) {
	return (
		<header className="cortext-board__column-header">
			<ColumnHeading column={ column } />
			<span
				className="cortext-board__column-count"
				aria-label={ sprintf(
					/* translators: %d: number of documents in a board column. */
					_n(
						'%d document',
						'%d documents',
						column.rows.length,
						'cortext'
					),
					column.rows.length
				) }
			>
				{ column.rows.length }
			</span>
		</header>
	);
}
