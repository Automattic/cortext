import { __, _n, sprintf } from '@wordpress/i18n';
import {
	Modal,
	SearchControl,
	Spinner,
	TextHighlight,
} from '@wordpress/components';
import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import {
	chevronRight,
	Icon,
	moreHorizontal,
	moveTo as moveIcon,
} from '@wordpress/icons';

import './MoveDocumentModal.scss';

import {
	documentTitle,
	listIconForRecord,
	useDocumentActions,
} from '../../documents';
import { isPhoneScreen } from '../../hooks/usePhoneScreen';
import { isComposingEvent } from '../../utils/keyboard';
import useMovePlaces from './useMovePlaces';
import { focusDocumentRow } from './useSidebarDnd';

const TREE_ID = 'cortext-move-document-places';
const TOP_LEVEL_ID = 0;

function rowId( key ) {
	return `cortext-move-document-place-${ key }`;
}

function moreLabel( count ) {
	return sprintf(
		/* translators: %d: number of documents */
		_n( 'Show %d more', 'Show %d more', count, 'cortext' ),
		count
	);
}

/**
 * Picks where a document goes: the top level or inside another document,
 * found in the tree or by name. The search field keeps the focus; up and down
 * go through the tree, right and left open and close it while the field is
 * empty, and Enter picks. Only a place it can go to lights up; the others say
 * why it can't.
 *
 * @param {Object}   props
 * @param {Object}   props.record  Document being moved.
 * @param {Function} props.onClose Closes the picker.
 */
export default function MoveDocumentModal( { record, onClose } ) {
	const [ search, setSearch ] = useState( '' );
	// Undefined until someone goes to a row, null over one that can't be picked.
	const [ activeKey, setActiveKey ] = useState();
	const [ movingTo, setMovingTo ] = useState( null );
	const [ moveError, setMoveError ] = useState( null );
	const scrollRef = useRef( null );
	const { move } = useDocumentActions();
	const {
		rows,
		path,
		parent,
		isStale,
		hasMore,
		error: loadError,
		toggle,
		loadMore,
	} = useMovePlaces( record.id, search );
	const needle = search.trim();
	const isMoving = movingTo !== null;
	const isAtTopLevel = path?.length === 0;

	const topLevel = useMemo( () => {
		const title = __( 'Top level', 'cortext' );
		return title.toLocaleLowerCase().includes( needle.toLocaleLowerCase() )
			? { type: 'top', key: TOP_LEVEL_ID, title }
			: null;
	}, [ needle ] );
	const currentParentId = path ? path.at( -1 ) ?? TOP_LEVEL_ID : null;
	const canChoose = ( row ) =>
		row.key !== currentParentId &&
		( row.type === 'top' ||
			( row.record?.can_hold &&
				row.key !== record.id &&
				! row.isInsideMoving ) );

	const isCurrentParent = ( row ) => row.key === currentParentId;
	// Why a document can't be picked, when its title doesn't tell.
	const reasonFor = ( row ) => {
		if ( row.type !== 'document' || isCurrentParent( row ) ) {
			return null;
		}
		if ( row.key === record.id ) {
			return __( 'Moving this', 'cortext' );
		}
		if ( row.isInsideMoving ) {
			return __( 'Moves with it', 'cortext' );
		}
		if ( row.record.can_hold ) {
			return null;
		}
		return row.record.cortext_defines_trait
			? __( "Can't hold documents", 'cortext' )
			: __( "You can't edit it", 'cortext' );
	};

	// What the arrow keys go through: in the tree, all but the document that
	// moves; in a search, every row. They stop at places that can't be
	// picked too, to open them and to hear why.
	const stops = [ topLevel, ...( rows ?? [] ) ].filter(
		( row ) =>
			row && row.type !== 'loading' && ( needle || row.key !== record.id )
	);
	// Nothing is picked on opening, so Enter can't move it by accident.
	const firstFound = needle
		? stops.find( ( row ) => ! row.isContext && canChoose( row ) ) ??
		  stops.find( ( row ) => ! row.isContext )
		: undefined;
	const active =
		activeKey === null
			? undefined
			: stops.find( ( row ) => row.key === activeKey ) ?? firstFound;

	const rowElement = ( key ) =>
		scrollRef.current?.querySelector( `#${ rowId( key ) }` );

	// The tree opens with the document in sight.
	const isTreeReady = Boolean( rows ) && ! needle;
	useEffect( () => {
		if ( isTreeReady ) {
			rowElement( record.id )?.scrollIntoView?.( { block: 'center' } );
		}
	}, [ isTreeReady, record.id ] );

	const goTo = ( row ) => {
		setActiveKey( row.key );
		rowElement( row.key )?.scrollIntoView?.( { block: 'nearest' } );
	};

	const choose = async ( row ) => {
		if ( isMoving || ! row ) {
			return;
		}
		if ( row.type === 'more' ) {
			loadMore( row.parentId, row.offset );
			return;
		}
		if ( ! canChoose( row ) ) {
			return;
		}
		setMovingTo( row.key );
		setMoveError( null );
		try {
			await move( record, row.key, () => {
				// In a long branch its row may not have loaded.
				if ( ! focusDocumentRow( record.id ) ) {
					focusDocumentRow( row.key );
				}
			} );
			onClose();
		} catch ( error ) {
			setMoveError(
				error?.message ?? __( "Couldn't move the document.", 'cortext' )
			);
			setMovingTo( null );
		}
	};

	const onKeyDown = ( event ) => {
		if ( isComposingEvent( event ) || isMoving || ! stops.length ) {
			return;
		}
		const index = stops.indexOf( active );
		if ( event.key === 'ArrowDown' || event.key === 'ArrowUp' ) {
			event.preventDefault();
			const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
			goTo( stops[ next ] ?? stops.at( next < 0 ? -1 : 0 ) );
		} else if ( event.key === 'Enter' ) {
			event.preventDefault();
			// It waits for the results of what's typed.
			if ( ! isStale ) {
				choose( active );
			}
		} else if (
			active &&
			! search &&
			( event.key === 'ArrowRight' || event.key === 'ArrowLeft' )
		) {
			event.preventDefault();
			// As in any tree: right opens, then goes in; left closes, then
			// goes out. The other way round in a right-to-left language.
			const isRtl = event.currentTarget.ownerDocument.dir === 'rtl';
			const isInward = ( event.key === 'ArrowRight' ) !== isRtl;
			if ( isInward && active.canExpand && ! active.isExpanded ) {
				toggle( active.key, true );
			} else if ( isInward && active.isExpanded ) {
				const child = stops[ index + 1 ];
				if ( child?.depth > active.depth ) {
					goTo( child );
				}
			} else if ( ! isInward && active.isExpanded ) {
				toggle( active.key, false );
			} else if ( ! isInward && active.depth > 0 ) {
				goTo(
					stops
						.slice( 0, index )
						.findLast( ( row ) => row.depth < active.depth )
				);
			}
		}
	};

	const renderRow = ( row ) => {
		if ( row.type === 'loading' ) {
			return (
				<li
					key={ row.key }
					role="none"
					className="cortext-move-document__place"
					style={ { '--cortext-depth': row.depth } }
				>
					<Spinner />
				</li>
			);
		}
		const isDocument = row.type === 'document';
		let icon = <Icon icon={ moveIcon } size={ 20 } />;
		let title = row.title;
		if ( isDocument ) {
			icon = listIconForRecord( row.record, 16 );
			title = documentTitle( row.record );
		} else if ( row.type === 'more' ) {
			icon = <Icon icon={ moreHorizontal } size={ 20 } />;
			title = moreLabel( row.count );
		}
		const isDisabled = row.type !== 'more' && ! canChoose( row );
		const reason = reasonFor( row );
		const classes = [ 'cortext-move-document__place' ];
		if ( row === active ) {
			classes.push( isDisabled ? 'is-visited' : 'is-active' );
		}
		if ( isDisabled ) {
			classes.push( 'is-disabled' );
		}
		return (
			// The search field keeps the focus and takes the keys.
			// eslint-disable-next-line jsx-a11y/click-events-have-key-events
			<li
				key={ row.key }
				id={ rowId( row.key ) }
				className={ classes.join( ' ' ) }
				style={ { '--cortext-depth': row.depth ?? 0 } }
				role="treeitem"
				aria-level={ ( row.depth ?? 0 ) + 1 }
				aria-expanded={ row.canExpand ? row.isExpanded : undefined }
				aria-selected={ row === active && canChoose( row ) }
				aria-disabled={ isDisabled || undefined }
				aria-current={ isCurrentParent( row ) ? 'location' : undefined }
				onMouseMove={ () => {
					if ( ! isMoving ) {
						setActiveKey( isDisabled ? null : row.key );
					}
				} }
				onClick={ () => choose( row ) }
			>
				{ /* A key for the mouse; the arrow keys do the same. */ }
				{ /* eslint-disable-next-line jsx-a11y/click-events-have-key-events */ }
				<span
					className={
						'cortext-move-document__chevron' +
						( row.isExpanded ? ' is-expanded' : '' )
					}
					onClick={
						row.canExpand && ! needle
							? ( event ) => {
									event.stopPropagation();
									toggle( row.key, ! row.isExpanded );
							  }
							: undefined
					}
				>
					{ row.canExpand ? (
						<Icon icon={ chevronRight } size={ 20 } />
					) : null }
				</span>
				<span className="cortext-move-document__icon">{ icon }</span>
				<span className="cortext-move-document__title" title={ title }>
					{ needle && isDocument && ! row.isContext ? (
						<TextHighlight text={ title } highlight={ needle } />
					) : (
						title
					) }
				</span>
				{ isCurrentParent( row ) ? (
					<span className="cortext-move-document__tag">
						{ __( 'Now here', 'cortext' ) }
					</span>
				) : null }
				{ reason ? (
					<span className="cortext-move-document__reason">
						{ reason }
					</span>
				) : null }
				{ movingTo === row.key ? <Spinner /> : null }
			</li>
		);
	};

	let now = '\u00a0';
	if ( isAtTopLevel ) {
		now = __( 'Now at the top level', 'cortext' );
	} else if ( parent ) {
		now = sprintf(
			/* translators: %s: title of the document it's inside */
			__( 'Now inside “%s”', 'cortext' ),
			documentTitle( parent )
		);
	}
	const error = moveError ?? loadError?.message;

	return (
		<Modal
			className="cortext-move-document"
			title={ sprintf(
				/* translators: %s: title of the document being moved */
				__( 'Move “%s” to…', 'cortext' ),
				documentTitle( record )
			) }
			onRequestClose={ () => ! isMoving && onClose() }
			size="medium"
		>
			<p className="cortext-move-document__now">{ now }</p>
			<SearchControl
				__nextHasNoMarginBottom
				// The picker opens to find a place, so it starts in the
				// search. On a phone that would cover the tree with the
				// keyboard.
				// eslint-disable-next-line jsx-a11y/no-autofocus
				autoFocus={ ! isPhoneScreen() }
				label={ __( 'Search documents', 'cortext' ) }
				placeholder={ __( 'Search documents', 'cortext' ) }
				value={ search }
				onChange={ ( next ) => {
					setSearch( next );
					setActiveKey( undefined );
				} }
				onKeyDown={ onKeyDown }
				role="combobox"
				aria-expanded
				aria-haspopup="tree"
				aria-controls={ TREE_ID }
				aria-autocomplete="list"
				aria-activedescendant={
					active ? rowId( active.key ) : undefined
				}
			/>
			<ul
				id={ TREE_ID }
				className="cortext-move-document__places"
				role="tree"
				aria-label={ __( 'Places', 'cortext' ) }
				aria-busy={ isMoving || isStale || ! rows }
			>
				{ topLevel ? renderRow( topLevel ) : null }
				<li role="none" className="cortext-move-document__scroll">
					<ul role="none" ref={ scrollRef }>
						{ rows?.map( renderRow ) }
						{ ! rows && ! error ? (
							<li
								role="none"
								className="cortext-move-document__message"
							>
								<Spinner />
							</li>
						) : null }
						{ rows && ! isStale && stops.length === 0 ? (
							<li
								role="none"
								className="cortext-move-document__message"
							>
								{ __( 'No documents match.', 'cortext' ) }
							</li>
						) : null }
						{ hasMore ? (
							<li
								role="none"
								className="cortext-move-document__message"
							>
								{ __(
									'There are more. Keep typing to narrow them down.',
									'cortext'
								) }
							</li>
						) : null }
					</ul>
				</li>
			</ul>
			<p className="cortext-move-document__error" role="alert">
				{ error }
			</p>
		</Modal>
	);
}
