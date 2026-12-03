import { useMemo } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import Chip from '../fields/Chip';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import BoardCard from './BoardCard';
import { boardColumns, resolveBoardGroupField } from './boardColumns';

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

// Cortext's board layout: one column per option of a Status, select or
// multiselect property, with a card per row. `view` is the DataViews view the
// toolbar edits (card fields, cover, card size); `layout` holds the board's
// own settings.
export default function BoardLayout( {
	view,
	layout,
	fields,
	rows,
	optionOverrides,
	onOpenRow,
	empty,
} ) {
	const groupField = resolveBoardGroupField( fields, layout?.groupField );
	const fieldsById = useMemo(
		() => new Map( fields.map( ( field ) => [ field.id, field ] ) ),
		[ fields ]
	);
	const columns = useMemo(
		() =>
			boardColumns( rows, groupField, {
				elements:
					optionOverrides?.[ groupField?.id ] ??
					groupField?.cortextElements ??
					groupField?.elements,
				statusColumns: layout?.statusColumns,
			} ),
		[ rows, groupField, optionOverrides, layout?.statusColumns ]
	);
	const cardFields = useMemo(
		() =>
			( view?.fields ?? [] )
				.map( ( id ) => fieldsById.get( id ) )
				.filter( Boolean ),
		[ view?.fields, fieldsById ]
	);

	if ( ! groupField ) {
		return (
			<div className="cortext-board cortext-board--empty">
				<p>
					{ __(
						'Add a Status, Select or Multi-select property to sort cards into columns.',
						'cortext'
					) }
				</p>
			</div>
		);
	}

	const density = view?.layout?.density;
	return (
		<div
			className={
				'cortext-board' +
				( density ? ` cortext-board--${ density }` : '' )
			}
			style={ {
				'--cortext-board-column-width': `${
					view?.layout?.previewSize ?? 230
				}px`,
			} }
		>
			{ columns.map( ( column ) => (
				<section
					key={ column.id }
					className="cortext-board__column"
					aria-label={ column.label }
				>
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
					<div className="cortext-board__cards">
						{ column.rows.map( ( row ) => (
							<BoardCard
								key={ row.id }
								item={ row }
								titleField={ fieldsById.get( TITLE_FIELD_ID ) }
								mediaField={ fieldsById.get(
									view?.mediaField
								) }
								cardFields={ cardFields }
								onOpen={ onOpenRow }
							/>
						) ) }
					</div>
				</section>
			) ) }
			{ rows.length === 0 && empty ? (
				<div className="cortext-board__empty">{ empty }</div>
			) : null }
		</div>
	);
}
