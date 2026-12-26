import { Button } from '@wordpress/components';
import { useDispatch, useSelect } from '@wordpress/data';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { useCreateField } from '../../hooks/useFieldMutations';
import { canAddPropertyTo } from '../fields/AddPropertyForm';

// Says why a collection without a date to edit shows its documents where it
// does, and adds the date it lacks. `onAdd` gets the ID of the new property.
export default function MissingDateHint( { collectionId, dateField, onAdd } ) {
	const canAdd = useSelect(
		( select ) => canAddPropertyTo( select, collectionId ),
		[ collectionId ]
	);
	const { run: createField, isBusy } = useCreateField( collectionId );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );

	const addDate = async () => {
		try {
			const field = await createField( {
				title: __( 'Date', 'cortext' ),
				type: 'date',
			} );
			onAdd( `field-${ field.id }` );
			createSuccessNotice( __( 'Date property added.', 'cortext' ), {
				type: 'snackbar',
			} );
		} catch ( error ) {
			createErrorNotice(
				error?.message ??
					__( "Couldn't add the date property.", 'cortext' ),
				{ type: 'snackbar' }
			);
		}
	};

	return (
		<div className="cortext-calendar__hint">
			<p>
				{ dateField.id === 'modified_at'
					? __(
							'This collection has no date property, so documents show on the day they were last edited.',
							'cortext'
					  )
					: __(
							'This collection has no date property, so documents show on the day they were created.',
							'cortext'
					  ) }
			</p>
			{ canAdd ? (
				<Button
					size="compact"
					variant="secondary"
					isBusy={ isBusy }
					disabled={ isBusy }
					accessibleWhenDisabled
					onClick={ addDate }
				>
					{ __( 'Add a date property', 'cortext' ) }
				</Button>
			) : null }
		</div>
	);
}
