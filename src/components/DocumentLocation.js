import apiFetch from '@wordpress/api-fetch';
import { Button } from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { Icon, box, chevronDown, moveTo } from '@wordpress/icons';
import { addQueryArgs } from '@wordpress/url';

import { DOCUMENT_POST_TYPE } from '../collections';
import { listIconForRecord } from '../documents';
import { moveDocuments } from '../documents/actions';
import { SIDEBAR_TREE_CHANGED_EVENT } from '../hooks/sidebarTreeInvalidation';
import MoveToModal from './MoveToModal';

import './DocumentLocation.scss';

function collectionsText( collections ) {
	return collections.length > 1
		? sprintf(
				/* translators: %d: number of collections */
				__( '%d collections', 'cortext' ),
				collections.length
		  )
		: collections[ 0 ]?.title;
}

/**
 * Says where a document is: its place in the sidebar first, and its
 * collections as a detail.
 *
 * @param {Object} location Entry of `/cortext/v1/document-locations`.
 * @return {{value: string, detail: ?string, icon: Object}} Text and icon.
 */
export function locationText( location ) {
	const { collections, parent_record: parent, status } = location;
	const inCollections = collectionsText( collections );
	const isRetired = [ 'crtxt_archived', 'trash' ].includes( status );
	const where = inCollections ?? __( 'its collections', 'cortext' );
	if ( ! location.cortext_in_tree ) {
		return {
			value: isRetired
				? /* translators: %s: collection title, or "3 collections" */
				  sprintf( __( 'Was only in %s', 'cortext' ), where )
				: /* translators: %s: collection title, or "3 collections" */
				  sprintf( __( 'Only in %s', 'cortext' ), where ),
			icon: collections[ 0 ]
				? listIconForRecord( collections[ 0 ], 16 )
				: null,
		};
	}
	const alsoIn =
		inCollections &&
		/* translators: %s: collection title, or "3 collections" */
		sprintf( __( 'Also in %s', 'cortext' ), inCollections );
	let value = __( 'Top level', 'cortext' );
	let icon = <Icon icon={ moveTo } size={ 18 } />;
	if ( location.parent > 0 ) {
		value = parent
			? parent.title
			: __( 'In a document you can’t open', 'cortext' );
		icon = parent ? listIconForRecord( parent, 16 ) : null;
		if ( parent?.cortext_defines_trait ) {
			/* translators: %s: collection title */
			value = sprintf( __( 'Under %s', 'cortext' ), parent.title );
		}
	}
	if ( isRetired ) {
		/* translators: %s: place in the sidebar */
		value = sprintf( __( 'Was in: %s', 'cortext' ), value );
		icon = <Icon icon={ box } size={ 18 } />;
	}
	return {
		value,
		detail: [
			location.in_sidebar ? null : __( 'Not in the sidebar', 'cortext' ),
			alsoIn,
		]
			.filter( Boolean )
			.join( ' · ' ),
		icon,
		isRetired,
	};
}

/**
 * The document's place, which opens "Move to…".
 *
 * @param {Object} props
 * @param {number} props.postId Document id.
 */
export default function DocumentLocation( { postId } ) {
	const [ location, setLocation ] = useState( null );
	const [ isMoveOpen, setIsMoveOpen ] = useState( false );
	const { invalidateResolution, receiveEntityRecords } =
		useDispatch( 'core' );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( 'core/notices' );
	const { record } = useEntityRecord(
		'postType',
		DOCUMENT_POST_TYPE,
		postId
	);

	const load = useCallback( () => {
		apiFetch( {
			path: addQueryArgs( '/cortext/v1/document-locations', {
				ids: [ postId ],
			} ),
		} ).then(
			( [ next ] ) => setLocation( next ),
			() => {}
		);
	}, [ postId ] );
	// A drag in the sidebar or a trait change reaches the record.
	const traits = record?.crtxt_trait?.join();
	useEffect( load, [ load, record?.parent, record?.status, traits ] );
	useEffect( () => {
		window.addEventListener( SIDEBAR_TREE_CHANGED_EVENT, load );
		return () =>
			window.removeEventListener( SIDEBAR_TREE_CHANGED_EVENT, load );
	}, [ load ] );

	const isCurrent = location?.id === Number( postId );
	const text = isCurrent ? locationText( location ) : null;
	const isRetired = [ 'crtxt_archived', 'trash' ].includes(
		location?.status
	);
	const content = text ? (
		<>
			<span className="cortext-document-location__icon">
				{ text.icon }
			</span>
			<span className="cortext-document-location__value">
				{ text.value }
			</span>
		</>
	) : null;

	return (
		<div className="cortext-document-location">
			<span className="cortext-document-location__label">
				{ __( 'Location', 'cortext' ) }
			</span>
			<div className="cortext-document-location__place">
				{ text && ! isRetired && location.can_edit ? (
					<Button
						variant="secondary"
						size="compact"
						aria-haspopup="dialog"
						onClick={ () => setIsMoveOpen( true ) }
					>
						{ content }
						<Icon icon={ chevronDown } size={ 18 } />
					</Button>
				) : (
					<span className="cortext-document-location__text">
						{ content }
					</span>
				) }
				{ text?.detail ? (
					<span className="cortext-document-location__detail">
						{ text.detail }
					</span>
				) : null }
			</div>
			{ isMoveOpen && record ? (
				<MoveToModal
					records={ [ record ] }
					onMove={ ( records, destination, options ) =>
						moveDocuments(
							records,
							destination,
							{
								createErrorNotice,
								createSuccessNotice,
								invalidateResolution,
								receiveEntityRecords,
							},
							options
						)
					}
					onClose={ () => setIsMoveOpen( false ) }
				/>
			) : null }
		</div>
	);
}
