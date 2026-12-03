import { Button, Notice } from '@wordpress/components';
import { useCallback, useMemo, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { plus } from '@wordpress/icons';

import { useCreateRowDocument } from './rowDocumentCreation';

// Pull a simple `is` prefill from the active filters. Multi-value operators
// are ignored for now; this path only handles one scalar value per field.
// Filters already run on GET /cortext/v1/rows, so prefill is only a convenience
// for new rows, not the reason filtering works.
function prefillFromFilters( filters, fieldIds ) {
	const prefill = {};
	if ( ! Array.isArray( filters ) ) {
		return prefill;
	}
	for ( const filter of filters ) {
		if ( ! filter || typeof filter !== 'object' ) {
			continue;
		}
		const op = filter.operator;
		if ( op !== 'is' ) {
			continue;
		}
		const { field, value } = filter;
		if ( ! field || field === 'title' ) {
			continue;
		}
		if ( Array.isArray( value ) || value === null || value === undefined ) {
			continue;
		}
		if ( ! fieldIds.has( field ) ) {
			continue;
		}
		prefill[ field ] = value;
	}
	return prefill;
}

// `presetMeta` sets values on the new row ahead of the filter prefill, like
// the value of the board column the row is created in.
export default function DataViewNewRowButton( {
	collectionId,
	view,
	fields,
	onCreated,
	disabled,
	presetMeta,
	presentation = 'footer',
} ) {
	const [ isCreating, setIsCreating ] = useState( false );
	const [ error, setError ] = useState( null );
	const createRowDocument = useCreateRowDocument();

	const prefillableFieldIds = useMemo(
		() =>
			new Set(
				fields
					.filter(
						( f ) =>
							f.editable !== false && f.cortextType !== 'rollup'
					)
					.map( ( f ) => f.id )
			),
		[ fields ]
	);

	const onClick = useCallback( async () => {
		setIsCreating( true );
		setError( null );
		const meta = {
			...prefillFromFilters( view?.filters, prefillableFieldIds ),
			...presetMeta,
		};
		try {
			const created = await createRowDocument( {
				collectionId,
				meta,
			} );
			onCreated( created );
		} catch ( err ) {
			setError(
				err?.message ?? __( "Couldn't create a document.", 'cortext' )
			);
		} finally {
			setIsCreating( false );
		}
	}, [
		collectionId,
		view,
		prefillableFieldIds,
		presetMeta,
		onCreated,
		createRowDocument,
	] );

	const button = (
		<Button
			className={
				'cortext-data-view__new-row' +
				( presentation === 'grid-card'
					? ' cortext-data-view__new-row-card'
					: '' ) +
				( presentation === 'list-row'
					? ' cortext-data-view__new-row-list'
					: '' ) +
				( presentation === 'board-column'
					? ' cortext-board__new-row'
					: '' )
			}
			variant="tertiary"
			icon={ plus }
			onClick={ onClick }
			isBusy={ isCreating }
			disabled={ disabled || isCreating || ! collectionId }
		>
			{ __( 'New', 'cortext' ) }
		</Button>
	);
	const notice = error ? (
		<Notice
			status="error"
			isDismissible
			onRemove={ () => setError( null ) }
		>
			{ error }
		</Notice>
	) : null;

	if ( presentation === 'grid-card' ) {
		return (
			<div className="cortext-data-view__new-row-card-wrapper">
				{ button }
				{ notice }
			</div>
		);
	}

	return (
		<>
			{ button }
			{ notice }
		</>
	);
}
