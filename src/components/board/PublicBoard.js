import { useMemo } from '@wordpress/element';

import './board.scss';

import { TITLE_FIELD_ID } from '../dataViewColumns';
import BoardCard from './BoardCard';
import BoardColumnHeader from './BoardColumnHeader';
import BoardGap from './BoardGap';
import { boardColumns, resolveBoardGroupField } from './boardColumns';
import { boardContainerProps } from './boardContainer';

// The board on a published page: the same columns and cards as in the app,
// without moving, opening or creating rows. Kept apart from `BoardLayout` so
// the public script doesn't load drag and drop. `parts` is what
// `usePublicRows` says is loaded; without it, `rows` are all there is to show.
export default function PublicBoard( { view, layout, fields, rows, parts } ) {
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
				loaded: parts?.columns,
			} ),
		[
			rows,
			groupField,
			layout?.statusColumns,
			layout?.reverseColumns,
			layout?.hideEmptyColumns,
			parts?.columns,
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
						{ column.gapIndex !== null ? (
							<BoardGap column={ column } parts={ parts } />
						) : null }
					</div>
				</section>
			) ) }
		</div>
	);
}
