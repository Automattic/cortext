import {
	MenuGroup,
	MenuItem,
	Modal,
	SearchControl,
	Spinner,
} from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { listItem, moveTo as moveIcon } from '@wordpress/icons';

import { documentTitle, listIconForRecord } from '../documents';
import { OUTSIDE_TREE } from '../documents/actions';
import useMoveDestinations from '../documents/useMoveDestinations';

import './MoveToModal.scss';

/**
 * Picks the page to move documents into, the top level of the tree, or, for
 * pages with traits, their collections only. `onMove` receives the parent ID
 * (0 for the top level) or `OUTSIDE_TREE`; the modal stays open with the
 * error if it throws.
 *
 * @param {Object}   props
 * @param {Object[]} props.records      Documents to move.
 * @param {boolean}  props.inCollection The documents come from a
 *                                      collection's table.
 * @param {Function} props.onMove       Runs the move.
 * @param {Function} props.onClose      Closes the modal.
 */
export default function MoveToModal( {
	records,
	inCollection = false,
	onMove,
	onClose,
} ) {
	const [ search, setSearch ] = useState( '' );
	const [ movingTo, setMovingTo ] = useState( null );
	const [ error, setError ] = useState( null );
	const { destinations, showTopLevel, showOutsideTree, hasResolved } =
		useMoveDestinations( records, search, { inCollection } );

	const move = async ( parentId ) => {
		setMovingTo( parentId );
		setError( null );
		try {
			await onMove( parentId );
			onClose();
		} catch ( moveError ) {
			setError(
				moveError?.message ??
					__( "Couldn't move the document.", 'cortext' )
			);
			setMovingTo( null );
		}
	};

	const isMoving = movingTo !== null;
	const renderItem = ( parentId, icon, label ) => (
		<MenuItem
			key={ parentId }
			icon={ icon }
			iconPosition="left"
			disabled={ isMoving }
			accessibleWhenDisabled
			aria-busy={ movingTo === parentId || undefined }
			onClick={ () => move( parentId ) }
			suffix={ movingTo === parentId ? <Spinner /> : null }
		>
			{ label }
		</MenuItem>
	);

	return (
		<Modal
			className="cortext-move-to"
			title={ __( 'Move to', 'cortext' ) }
			onRequestClose={ () => {
				if ( ! isMoving ) {
					onClose();
				}
			} }
			size="small"
		>
			<SearchControl
				__nextHasNoMarginBottom
				// eslint-disable-next-line jsx-a11y/no-autofocus
				autoFocus
				value={ search }
				onChange={ setSearch }
				placeholder={ __( 'Search for a page', 'cortext' ) }
			/>
			<MenuGroup className="cortext-move-to__destinations">
				{ showTopLevel &&
					renderItem( 0, moveIcon, __( 'Top level', 'cortext' ) ) }
				{ showOutsideTree &&
					renderItem(
						OUTSIDE_TREE,
						listItem,
						records.length > 1
							? __( 'Only in their collections', 'cortext' )
							: __( 'Only in its collections', 'cortext' )
					) }
				{ destinations.map( ( page ) =>
					renderItem(
						page.id,
						listIconForRecord( page ),
						documentTitle( page )
					)
				) }
			</MenuGroup>
			{ ! hasResolved ? <Spinner /> : null }
			{ hasResolved &&
			! showTopLevel &&
			! showOutsideTree &&
			destinations.length === 0 ? (
				<p className="cortext-move-to__empty">
					{ search
						? __( 'No pages match your search.', 'cortext' )
						: __(
								'There are no other pages to move it into.',
								'cortext'
						  ) }
				</p>
			) : null }
			{ error ? (
				<p className="cortext-move-to__error" role="alert">
					{ error }
				</p>
			) : null }
		</Modal>
	);
}
