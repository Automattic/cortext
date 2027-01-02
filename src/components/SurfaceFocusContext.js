import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { useDispatch } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import TypingField from './TypingField';

// How often to check that the cursor has left the field. The field only hears
// it leave while the window has focus.
const HANDOVER_CHECK_MS = 50;

const NO_SURFACE_FOCUS_INTENT = {
	request: null,
	requestFromActivation: () => null,
	requestForDocument: () => null,
	requestForCreation: ( create ) => create(),
	cancel: () => {},
	consume: () => false,
	releaseOrigin: () => false,
	leave: () => {},
};

const SurfaceFocusContext = createContext( NO_SURFACE_FOCUS_INTENT );

// Offers the text nobody took, so it can be pasted somewhere else.
function useUntakenTextNotice() {
	const { createSuccessNotice, createWarningNotice } =
		useDispatch( noticesStore );

	return useCallback(
		( { token, title }, text ) => {
			const show = () =>
				createWarningNotice(
					title
						? sprintf(
								/* translators: %s: title of the document. */
								__(
									"What you typed wasn't added to “%s”.",
									'cortext'
								),
								title
						  )
						: __(
								"What you typed wasn't added to the new document.",
								'cortext'
						  ),
					{
						id: `cortext-untaken-text-${ token }`,
						type: 'snackbar',
						explicitDismiss: true,
						actions: [
							{
								label: __( 'Copy text', 'cortext' ),
								onClick: async () => {
									try {
										await window.navigator.clipboard.writeText(
											text
										);
									} catch {
										show();
										return;
									}
									createSuccessNotice(
										__( 'Text copied.', 'cortext' ),
										{
											id: 'cortext-untaken-text-copied',
											type: 'snackbar',
										}
									);
								},
							},
						],
					}
				);
			show();
		},
		[ createSuccessNotice, createWarningNotice ]
	);
}

/*
 * Stores a one-shot focus request for keyboard activation in the main sidebar.
 * It lives outside router state so back/forward navigation cannot replay it.
 *
 * A request from code is for a document someone is about to write in, so it
 * comes with a field that takes what they type until the document is ready.
 */
export function SurfaceFocusProvider( { children } ) {
	const [ request, setRequest ] = useState( null );
	const requestRef = useRef( null );
	const nextTokenRef = useRef( 0 );
	// The field outlives its request by a moment: until the cursor leaves it.
	const [ typing, setTyping ] = useState( null );
	const typingRef = useRef( null );
	const fieldRef = useRef( null );
	const showUntakenText = useUntakenTextNotice();

	const updateRequest = useCallback( ( nextRequest ) => {
		requestRef.current = nextRequest;
		setRequest( nextRequest );
	}, [] );

	// Gives what was typed to whoever said they'd take it.
	const closeField = useCallback( () => {
		const closing = typingRef.current;
		if ( ! closing ) {
			return;
		}
		const text = fieldRef.current?.value ?? '';
		typingRef.current = null;
		setTyping( null );
		if ( text && ! closing.take?.( text ) && text.trim() ) {
			showUntakenText( closing, text );
		}
	}, [ showUntakenText ] );

	const drop = useCallback( () => {
		if ( requestRef.current !== null ) {
			updateRequest( null );
		}
		closeField();
	}, [ closeField, updateRequest ] );

	// Text already typed still goes to its document, which then leaves the
	// cursor alone.
	const cancel = useCallback( () => {
		if (
			requestRef.current &&
			typingRef.current &&
			fieldRef.current?.value
		) {
			updateRequest( { ...requestRef.current, leavesCursor: true } );
			return;
		}
		drop();
	}, [ drop, updateRequest ] );

	const leave = useCallback(
		( documentId ) => {
			if (
				typingRef.current &&
				requestRef.current?.documentId &&
				String( requestRef.current.documentId ) === String( documentId )
			) {
				drop();
			}
		},
		[ drop ]
	);

	// Keys keep reaching the field until the document has the cursor, so the
	// text is read then.
	const handOver = useCallback( () => {
		const field = fieldRef.current;
		const handing = typingRef.current;
		if ( ! field || field.ownerDocument.activeElement !== field ) {
			closeField();
			return;
		}
		let interval = null;
		const finish = () => {
			clearInterval( interval );
			field.removeEventListener( 'blur', finish );
			if ( typingRef.current === handing ) {
				closeField();
			}
		};
		interval = setInterval( () => {
			if (
				typingRef.current !== handing ||
				field.ownerDocument.activeElement !== field
			) {
				finish();
			}
		}, HANDOVER_CHECK_MS );
		field.addEventListener( 'blur', finish );
	}, [ closeField ] );

	const consume = useCallback(
		( token, onConsume ) => {
			if ( requestRef.current?.token !== token ) {
				return false;
			}

			requestRef.current = null;
			// Claim the token, then run the focus callback before updating context.
			// Updating context first can rerender the editor and interrupt focus.
			const take = onConsume?.( fieldRef.current );
			if ( typingRef.current?.token === token ) {
				typingRef.current.take = take;
				if ( take ) {
					handOver();
				} else {
					closeField();
				}
			}
			setRequest( ( current ) =>
				current?.token === token ? null : current
			);
			return true;
		},
		[ closeField, handOver ]
	);

	const requestFromActivation = useCallback(
		( event, documentId ) => {
			// `click.detail === 0` covers keyboard and assistive-technology clicks.
			// Pointer activation leaves focus alone and cancels any pending request.
			if (
				event?.detail !== 0 ||
				documentId === null ||
				documentId === undefined ||
				! event.currentTarget
			) {
				cancel();
				return null;
			}

			drop();
			const nextRequest = {
				token: ++nextTokenRef.current,
				documentId,
				originElement: event.currentTarget,
			};
			updateRequest( nextRequest );
			return nextRequest.token;
		},
		[ cancel, drop, updateRequest ]
	);

	// A request from code, for a document about to open with nothing in the
	// sidebar behind it: a block that creates a page and opens it. A title just
	// given goes along, since the document may not have it yet.
	const requestForDocument = useCallback(
		( documentId, title ) => {
			drop();
			const nextRequest = {
				token: ++nextTokenRef.current,
				documentId,
				title,
				originElement: null,
			};
			updateRequest( nextRequest );
			typingRef.current = { token: nextRequest.token, title };
			setTyping( typingRef.current );
			return nextRequest.token;
		},
		[ drop, updateRequest ]
	);

	// The same for a document still to be created, so that what is typed while
	// the server answers isn't lost either. Returns what `create` does.
	const requestForCreation = useCallback(
		async ( create, title ) => {
			const token = requestForDocument( null, title );
			const isCurrent = () => requestRef.current?.token === token;
			try {
				const created = await create();
				if ( isCurrent() ) {
					updateRequest( {
						...requestRef.current,
						documentId: created.id,
					} );
				} else if ( ! requestRef.current ) {
					requestForDocument( created.id, title );
				}
				return created;
			} catch ( error ) {
				if ( isCurrent() ) {
					drop();
				}
				throw error;
			}
		},
		[ drop, requestForDocument, updateRequest ]
	);

	// Half a character, as in the middle of an accent, can't change place.
	const handleComposing = useCallback(
		( isComposing ) => {
			if ( requestRef.current ) {
				updateRequest( { ...requestRef.current, isComposing } );
			}
		},
		[ updateRequest ]
	);

	// For when the sidebar button behind a request is about to be hidden, as
	// when the drawer closes over the document it opened: losing focus there
	// doesn't cancel the request. Returns whether there was one.
	const releaseOrigin = useCallback( () => {
		if ( requestRef.current === null ) {
			return false;
		}
		updateRequest( { ...requestRef.current, originElement: null } );
		return true;
	}, [ updateRequest ] );

	useEffect( () => {
		const handlePopState = () => cancel();
		const handlePointerDown = () => cancel();
		// Captures the blur of any element too, and the drawer hides the
		// focused button as it closes.
		const handleWindowBlur = ( event ) => {
			// Someone who comes back to the window finds the cursor in the field.
			if ( event.target === window && ! typingRef.current ) {
				cancel();
			}
		};
		const handleFocusIn = ( event ) => {
			const pending = requestRef.current;
			if (
				pending?.originElement &&
				event.target !== pending.originElement
			) {
				cancel();
			}
		};

		// Capture `popstate` before the router publishes the new location.
		window.addEventListener( 'popstate', handlePopState, true );
		window.addEventListener( 'blur', handleWindowBlur, true );
		document.addEventListener( 'pointerdown', handlePointerDown, true );
		document.addEventListener( 'focusin', handleFocusIn, true );
		return () => {
			window.removeEventListener( 'popstate', handlePopState, true );
			window.removeEventListener( 'blur', handleWindowBlur, true );
			document.removeEventListener(
				'pointerdown',
				handlePointerDown,
				true
			);
			document.removeEventListener( 'focusin', handleFocusIn, true );
		};
	}, [ cancel ] );

	const value = useMemo(
		() => ( {
			request,
			requestFromActivation,
			requestForDocument,
			requestForCreation,
			cancel,
			consume,
			releaseOrigin,
			leave,
		} ),
		[
			request,
			requestFromActivation,
			requestForDocument,
			requestForCreation,
			cancel,
			consume,
			releaseOrigin,
			leave,
		]
	);

	return (
		<SurfaceFocusContext.Provider value={ value }>
			{ typing && (
				<TypingField
					key={ typing.token }
					fieldRef={ fieldRef }
					title={ typing.title }
					onComposing={ handleComposing }
				/>
			) }
			{ children }
		</SurfaceFocusContext.Provider>
	);
}

export function useSurfaceFocusIntent() {
	return useContext( SurfaceFocusContext );
}
