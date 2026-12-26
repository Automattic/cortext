import { speak } from '@wordpress/a11y';
import { Button } from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { pencil, update } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import { isComposingEvent } from '../../utils/keyboard';
import { linkAddress } from '../../utils/urlLabel';
import { refreshUrlTitle } from '../../utils/urlTitles';
import LoadedUrlLink from './UrlLink';

/**
 * A URL property in the properties panel: the link, and a pencil that edits
 * its address. Unlike other text, the address saves once it's finished, so no
 * half-typed one gets its title read.
 *
 * @param {Object}   props
 * @param {string}   props.label    Property name.
 * @param {number}   props.rowId    Row.
 * @param {string}   props.fieldId  Field, as `field-<id>`.
 * @param {?string}  props.value    Stored address.
 * @param {?Object}  props.meta     Row values, by key.
 * @param {boolean}  props.canLoad  Whether the address is saved.
 * @param {Function} props.onChange Saves an address.
 */
export default function UrlPropertyControl( {
	label,
	rowId,
	fieldId,
	value,
	meta,
	canLoad,
	onChange,
} ) {
	const text = String( value ?? '' );
	const isLink = linkAddress( text ) !== '';
	// Null while the address isn't being edited.
	const [ draft, setDraft ] = useState( null );
	const isEditing = draft !== null;
	const inputRef = useRef( null );
	const pencilRef = useRef( null );
	const returnsFocusRef = useRef( false );
	const { createErrorNotice } = useDispatch( noticesStore );

	useEffect( () => {
		if ( isEditing && isLink ) {
			inputRef.current?.focus();
			inputRef.current?.select();
		} else if ( ! isEditing && returnsFocusRef.current ) {
			( pencilRef.current ?? inputRef.current )?.focus();
		}
		returnsFocusRef.current = false;
		// Only when editing starts or ends.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ isEditing ] );

	// The panel can go away mid-edit, as when it moves to the next document.
	// A layout effect runs before the panel flushes its pending saves.
	const saveDraftRef = useRef( null );
	saveDraftRef.current = () => {
		if ( isEditing && draft.trim() !== text ) {
			onChange( draft.trim() );
			return true;
		}
		return false;
	};
	useLayoutEffect( () => () => saveDraftRef.current(), [] );

	const close = ( { returnFocus = false } = {} ) => {
		returnsFocusRef.current = returnFocus;
		setDraft( null );
	};

	const refresh = async () => {
		const hasNewAddress = saveDraftRef.current();
		close( { returnFocus: true } );
		// A new address gets its title once it's saved.
		if ( hasNewAddress ) {
			return;
		}
		if ( await refreshUrlTitle( rowId, fieldId ) ) {
			speak( __( 'Title refreshed.', 'cortext' ) );
		} else {
			createErrorNotice(
				__( "Couldn't load the link's title.", 'cortext' ),
				{ id: 'cortext-url-title-failed', type: 'snackbar' }
			);
		}
	};

	if ( isLink && ! isEditing ) {
		return (
			<div className="cortext-row-detail__url">
				<LoadedUrlLink
					rowId={ rowId }
					fieldId={ fieldId }
					value={ text }
					meta={ meta }
					canLoad={ canLoad }
				/>
				<Button
					ref={ pencilRef }
					icon={ pencil }
					size="small"
					label={ __( 'Edit link', 'cortext' ) }
					onClick={ () => setDraft( text ) }
				/>
			</div>
		);
	}

	return (
		<div className="cortext-row-detail__url">
			<input
				ref={ inputRef }
				type="text"
				inputMode="url"
				aria-label={ label }
				className="cortext-row-detail__property-editable-text"
				placeholder={ isEditing ? '' : __( 'Empty', 'cortext' ) }
				value={ draft ?? text }
				onFocus={ () => setDraft( ( current ) => current ?? text ) }
				onChange={ ( event ) => setDraft( event.currentTarget.value ) }
				onBlur={ () => {
					if ( isEditing ) {
						saveDraftRef.current();
						close();
					}
				} }
				onKeyDown={ ( event ) => {
					if ( isComposingEvent( event ) || ! isEditing ) {
						return;
					}
					if ( event.key === 'Enter' ) {
						event.preventDefault();
						if ( linkAddress( draft ) ) {
							saveDraftRef.current();
							close( { returnFocus: true } );
						} else {
							event.currentTarget.blur();
						}
					} else if (
						event.key === 'Escape' &&
						( isLink || draft !== text )
					) {
						event.preventDefault();
						event.stopPropagation();
						close( { returnFocus: isLink } );
						speak( __( 'Edit cancelled.', 'cortext' ) );
					}
				} }
			/>
			{ isLink ? (
				<Button
					icon={ update }
					size="small"
					aria-label={ __( 'Refresh title', 'cortext' ) }
					// Keeps the focus, whose loss would end the edit first.
					onMouseDown={ ( event ) => event.preventDefault() }
					onClick={ refresh }
				>
					{ __( 'Title', 'cortext' ) }
				</Button>
			) : null }
		</div>
	);
}
