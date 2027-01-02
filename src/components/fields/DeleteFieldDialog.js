import { __, _n, sprintf } from '@wordpress/i18n';
import {
	Button,
	Modal,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';

import { documentTitle } from '../../documents/title';
import { useFieldDependents } from '../../hooks/useFieldMutations';

function DependentList( { dependents, collectionId, message, hiddenMessage } ) {
	const named = dependents.filter( ( { collection } ) => collection );
	const hiddenCount = dependents.length - named.length;
	return (
		<>
			{ named.length > 0 ? (
				<p>
					{ sprintf( message( named.length ), named.length ) }{ ' ' }
					{ named
						.map( ( { id, title, collection } ) =>
							collection.id === Number( collectionId )
								? title || `#${ id }`
								: sprintf(
										/* translators: 1: property name, 2: name of the collection it's in */
										__( '%1$s (in %2$s)', 'cortext' ),
										title || `#${ id }`,
										documentTitle( collection )
								  )
						)
						.join( ', ' ) }
				</p>
			) : null }
			{ hiddenCount > 0 ? (
				<p>{ sprintf( hiddenMessage( hiddenCount ), hiddenCount ) }</p>
			) : null }
		</>
	);
}

// Asks before deleting a property, once it knows what else goes with it: the
// other side of a relation, and the rollups and formulas that use either, in
// any collection.
export default function DeleteFieldDialog( {
	recordId,
	collectionId,
	onConfirm,
	onCancel,
} ) {
	const { run } = useFieldDependents();
	const [ dependents, setDependents ] = useState( null );
	// Why it can't be deleted, in place of the question.
	const [ problem, setProblem ] = useState( null );

	useEffect( () => {
		let cancelled = false;
		run( recordId ).then(
			( next ) => ! cancelled && setDependents( next ),
			() =>
				! cancelled &&
				setProblem(
					__(
						"Couldn't check what else deleting this property would delete. Check your connection and try again.",
						'cortext'
					)
				)
		);
		return () => {
			cancelled = true;
		};
	}, [ run, recordId ] );

	if ( problem ) {
		return (
			<Modal
				contentLabel={ problem }
				onRequestClose={ onCancel }
				size="medium"
				__experimentalHideHeader
			>
				<p>{ problem }</p>
				<HStack justify="flex-end">
					<Button
						variant="primary"
						onClick={ onCancel }
						__next40pxDefaultSize
					>
						{ __( 'Close', 'cortext' ) }
					</Button>
				</HStack>
			</Modal>
		);
	}

	if ( ! dependents ) {
		return null;
	}

	const ofType = ( type ) =>
		dependents.filter( ( dependent ) => dependent.type === type );
	// Only a relation brings another one: its other side.
	const [ otherSide ] = ofType( 'relation' );

	const handleConfirm = async () => {
		try {
			await onConfirm();
		} catch ( error ) {
			setProblem(
				// Deleting the other side takes editing its collection too.
				otherSide && error?.code === 'rest_cannot_delete'
					? __(
							"You can't delete this property because its linked property is in a collection you can't edit.",
							'cortext'
					  )
					: __(
							"Couldn't delete this property. Try again.",
							'cortext'
					  )
			);
		}
	};

	return (
		<ConfirmDialog
			onConfirm={ handleConfirm }
			onCancel={ onCancel }
			confirmButtonText={ __( 'Delete', 'cortext' ) }
		>
			<p>
				{ __(
					'Delete this property? Existing values for this property will be removed from every document.',
					'cortext'
				) }
			</p>
			{ otherSide ? (
				<p>
					{ otherSide.collection
						? sprintf(
								/* translators: 1: property name, 2: name of the collection it's in */
								__(
									'This also deletes the property “%1$s” in %2$s, and its values.',
									'cortext'
								),
								otherSide.title || `#${ otherSide.id }`,
								documentTitle( otherSide.collection )
						  )
						: __(
								"This also deletes the linked property in a collection you don't have access to, and its values.",
								'cortext'
						  ) }
				</p>
			) : null }
			<DependentList
				dependents={ ofType( 'rollup' ) }
				collectionId={ collectionId }
				message={ ( count ) =>
					/* translators: %d: number of dependent rollup properties */
					_n(
						'This also deletes %d rollup that uses it:',
						'This also deletes %d rollups that use it:',
						count,
						'cortext'
					)
				}
				hiddenMessage={ ( count ) =>
					/* translators: %d: number of dependent rollup properties */
					_n(
						"This also deletes %d rollup in a collection you don't have access to.",
						"This also deletes %d rollups in collections you don't have access to.",
						count,
						'cortext'
					)
				}
			/>
			<DependentList
				dependents={ ofType( 'formula' ) }
				collectionId={ collectionId }
				message={ ( count ) =>
					/* translators: %d: number of dependent formula properties */
					_n(
						'This also deletes %d formula that uses it:',
						'This also deletes %d formulas that use it:',
						count,
						'cortext'
					)
				}
				hiddenMessage={ ( count ) =>
					/* translators: %d: number of dependent formula properties */
					_n(
						"This also deletes %d formula in a collection you don't have access to.",
						"This also deletes %d formulas in collections you don't have access to.",
						count,
						'cortext'
					)
				}
			/>
		</ConfirmDialog>
	);
}
