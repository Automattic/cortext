import { useMemo } from '@wordpress/element';

import './board.scss';

import { TITLE_FIELD_ID } from '../dataViewColumns';
import BoardCard from './BoardCard';
import BoardColumnHeader from './BoardColumnHeader';
import { boardColumns, resolveBoardGroupField } from './boardColumns';
import { boardContainerProps } from './boardContainer';

// The board on a published page: the same columns and cards as in the app,
// without moving, opening or creating rows. Kept apart from `BoardLayout` so
// the public script doesn't load drag and drop.
export default function PublicBoard( { view, layout, fields, rows } ) {
	const groupField = resolveBoardGroupField( fields, layout?.groupField );
	const fieldsById = useMemo(
		() => new Map( fields.map( ( field ) => [ field.id, field ] ) ),
		[ fields ]
	);
	const columns = useMemo(
		() =>
			boardColumns( rows, groupField, {
				statusColumns: layout?.statusColumns,
				reverseColumns: layout?.reverseColumns,
				hideEmptyColumns: layout?.hideEmptyColumns,
			} ),
		[
			rows,
			groupField,
			layout?.statusColumns,
			layout?.reverseColumns,
			layout?.hideEmptyColumns,
		]
	);
	const cardFields = ( view?.fields ?? [] )
		.map( ( id ) => fieldsById.get( id ) )
		.filter( Boolean );

	return (
		<div { ...boardContainerProps( view ) }>
			{ columns.map( ( column ) => (
				<section
					key={ column.id }
					className="cortext-board__column"
					aria-label={ column.label }
				>
					<BoardColumnHeader column={ column } />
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
							/>
						) ) }
					</div>
				</section>
			) ) }
		</div>
	);
}
