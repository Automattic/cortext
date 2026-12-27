import { speak } from '@wordpress/a11y';
import apiFetch from '@wordpress/api-fetch';
import { Button, SearchControl, Spinner } from '@wordpress/components';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, isRTL, sprintf } from '@wordpress/i18n';
import { Icon, chevronLeft, chevronRight } from '@wordpress/icons';
import { addQueryArgs } from '@wordpress/url';

import useDebouncedValue from '../hooks/useDebouncedValue';
import { InitialsAvatar } from './fields/PersonChips';

const SEARCH_DEBOUNCE_MS = 200;
// How close to the end of the list the next people start loading, in pixels.
const LOAD_AHEAD = 200;

/**
 * Asks how many people can edit a document, and who the first ones are.
 *
 * @param {number} postId Document ID.
 * @return {{status: string, data: ?Object}} `loading`, `ready` or `error`, and the response.
 */
export function useDocumentPeople( postId ) {
	const [ state, setState ] = useState( { status: 'loading' } );

	useEffect( () => {
		let isCurrent = true;
		apiFetch( { path: `/cortext/v1/documents/${ postId }/visibility` } )
			.then( ( data ) => {
				if ( isCurrent ) {
					setState( { status: 'ready', data } );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setState( { status: 'error' } );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ postId ] );

	return state;
}

/**
 * Loads the people who can edit a document page by page.
 *
 * @param {number} postId Document ID.
 * @param {string} search Part of a name.
 * @return {{people: Object[], next: ?number, status: string, loadMore: Function}} People so far.
 */
function usePeoplePages( postId, search ) {
	const [ state, setState ] = useState( {
		people: [],
		next: 0,
		status: 'loading',
		search,
	} );
	const requestRef = useRef( null );

	const load = useCallback(
		async ( people, offset ) => {
			const request = {};
			requestRef.current = request;
			const isCurrent = () => requestRef.current === request;
			setState( ( current ) => ( { ...current, status: 'loading' } ) );
			let found = [];
			let next = offset;
			try {
				// A page can have nobody who can edit it, with more to come.
				do {
					const page = await apiFetch( {
						path: addQueryArgs(
							`/cortext/v1/documents/${ postId }/visibility/people`,
							{ search, offset: next }
						),
					} );
					if ( ! isCurrent() ) {
						return;
					}
					found = page.people;
					next = page.next;
				} while ( found.length === 0 && next !== null );
				setState( {
					people: [ ...people, ...found ],
					next,
					status: 'ready',
					search,
				} );
			} catch {
				if ( isCurrent() ) {
					setState( { people, next, status: 'error', search } );
				}
			}
		},
		[ postId, search ]
	);

	useEffect( () => {
		load( [], 0 );
		return () => {
			requestRef.current = null;
		};
	}, [ load ] );

	return {
		...state,
		// Until it answers, the people are still those of the last search.
		status: state.search === search ? state.status : 'loading',
		loadMore: () => load( state.people, state.next ),
	};
}

export function countLabel( count, hasMore ) {
	if ( hasMore ) {
		/* translators: %d: number of people; there are more */
		return sprintf( __( '%d+ people', 'cortext' ), count );
	}
	return sprintf(
		/* translators: %d: number of people */
		_n( '%d person', '%d people', count, 'cortext' ),
		count
	);
}

function foundLabel( count, hasMore ) {
	if ( count === 0 ) {
		return __( 'No people found.', 'cortext' );
	}
	if ( hasMore ) {
		return sprintf(
			/* translators: %d: number of people */
			_n(
				'Showing the first %d person.',
				'Showing the first %d people.',
				count,
				'cortext'
			),
			count
		);
	}
	return sprintf(
		/* translators: %d: number of people */
		_n( '%d person found.', '%d people found.', count, 'cortext' ),
		count
	);
}

export function groupLabel( { everyone, others } ) {
	return everyone && others.length === 0
		? __( 'Everyone in this workspace', 'cortext' )
		: __( 'People in this workspace', 'cortext' );
}

function Person( { person, saysAccess = false } ) {
	return (
		<li>
			<InitialsAvatar name={ person.name } />
			<span className="cortext-share__name">
				{ person.name }
				{ person.isCurrentUser ? (
					<>
						{ ' ' }
						<span>{ __( '(You)', 'cortext' ) }</span>
					</>
				) : null }
				{ saysAccess && ! person.seesWorkspace ? (
					<small>
						{ __( "Can't open every document", 'cortext' ) }
					</small>
				) : null }
			</span>
			{ /* The lists only have people who can edit it. */ }
			<span className="cortext-share__access">
				{ __( 'Can edit', 'cortext' ) }
			</span>
		</li>
	);
}

/**
 * The people in the workspace who can edit the document: by name when they
 * are few, or a row that opens the whole list.
 *
 * @param {Object}   props
 * @param {string}   props.status     Whether the people have loaded.
 * @param {?Object}  props.data       The people.
 * @param {Object}   props.rowRef     Ref of the row.
 * @param {Function} props.onOpenList Opens the whole list.
 */
export default function SharePeople( { status, data, rowRef, onOpenList } ) {
	let content = null;
	if ( status === 'loading' ) {
		content = <Spinner />;
	} else if ( status === 'error' ) {
		content = (
			<p>
				{ __( "Couldn't load who can see this document.", 'cortext' ) }
			</p>
		);
	} else if ( ! data.hasMore && data.people.length === data.total ) {
		content = (
			<>
				<h3>{ __( 'People in this workspace', 'cortext' ) }</h3>
				<FewPeople people={ data.people } />
			</>
		);
	} else {
		content = (
			<>
				<Button
					ref={ rowRef }
					className="cortext-share__everyone"
					onClick={ onOpenList }
				>
					<span className="cortext-share__avatars">
						{ data.people.map( ( { id, name } ) => (
							<InitialsAvatar key={ id } name={ name } />
						) ) }
					</span>
					<span className="cortext-share__name">
						<strong>{ groupLabel( data ) }</strong>{ ' ' }
						<small>
							{ countLabel(
								data.total - data.others.length,
								data.hasMore
							) }
						</small>
					</span>{ ' ' }
					<span className="cortext-share__access">
						{ __( 'Can edit', 'cortext' ) }
					</span>
					<Icon icon={ isRTL() ? chevronLeft : chevronRight } />
				</Button>
				{ data.others.length > 0 ? (
					<ul>
						{ data.others.map( ( person ) => (
							<Person
								key={ person.id }
								person={ person }
								saysAccess
							/>
						) ) }
					</ul>
				) : null }
			</>
		);
	}
	return <section className="cortext-share__people">{ content }</section>;
}

function FewPeople( { people } ) {
	if ( people.length === 1 && people[ 0 ].isCurrentUser ) {
		return <p>{ __( 'Only you', 'cortext' ) }</p>;
	}

	// Some roles open only the documents they create.
	const others = people.filter( ( person ) => ! person.seesWorkspace );
	let access = __(
		'They have access to the whole workspace, not only this document.',
		'cortext'
	);
	if ( others.length === 1 && others[ 0 ].isCurrentUser ) {
		access = __(
			'Everyone else has access to the whole workspace, not only this document.',
			'cortext'
		);
	} else if ( others.length > 0 ) {
		access = sprintf(
			/* translators: %s: names of people, separated by commas */
			__(
				'Everyone except %s has access to the whole workspace, not only this document.',
				'cortext'
			),
			others.map( ( { name } ) => name ).join( ', ' )
		);
	}

	return (
		<>
			<p>{ access }</p>
			<ul>
				{ [ ...people ]
					.sort(
						( a, b ) =>
							Number( b.isCurrentUser ) -
								Number( a.isCurrentUser ) ||
							a.name.localeCompare( b.name )
					)
					.map( ( person ) => (
						<Person key={ person.id } person={ person } />
					) ) }
			</ul>
		</>
	);
}

/**
 * Everybody who can edit the document, with a search. People load as you
 * scroll.
 *
 * @param {Object} props
 * @param {number} props.postId Document ID.
 */
export function AllPeople( { postId } ) {
	const [ search, setSearch ] = useState( '' );
	const settledSearch = useDebouncedValue(
		search.trim(),
		SEARCH_DEBOUNCE_MS
	);
	const { people, next, status, loadMore } = usePeoplePages(
		postId,
		settledSearch
	);
	const listRef = useRef( null );
	const spokenSearchRef = useRef( '' );

	const loadNearTheEnd = () => {
		const { scrollHeight, scrollTop, clientHeight } = listRef.current;
		if (
			status === 'ready' &&
			next !== null &&
			scrollHeight - scrollTop - clientHeight < LOAD_AHEAD
		) {
			loadMore();
		}
	};
	// The people so far may not fill the list, and then it doesn't scroll.
	useEffect( loadNearTheEnd );

	useEffect( () => {
		listRef.current.scrollTop = 0;
	}, [ settledSearch ] );

	useEffect( () => {
		if ( status !== 'ready' || spokenSearchRef.current === settledSearch ) {
			return;
		}
		spokenSearchRef.current = settledSearch;
		speak( foundLabel( people.length, next !== null ) );
	}, [ status, settledSearch, people, next ] );

	return (
		<div className="cortext-share__all">
			<SearchControl
				__nextHasNoMarginBottom
				label={ __( 'Search people', 'cortext' ) }
				placeholder={ __( 'Search people', 'cortext' ) }
				value={ search }
				onChange={ setSearch }
			/>
			{ /* A list that scrolls has to take focus to scroll with the
			keyboard. */ }
			<div
				ref={ listRef }
				className="cortext-share__scroll"
				role="region"
				aria-label={ __( 'People', 'cortext' ) }
				aria-busy={ status === 'loading' }
				tabIndex={ 0 }
				onScroll={ loadNearTheEnd }
			>
				{ people.length > 0 ? (
					<ul>
						{ people.map( ( person ) => (
							<Person
								key={ person.id }
								person={ person }
								saysAccess
							/>
						) ) }
					</ul>
				) : null }
				{ status === 'loading' ? <Spinner /> : null }
				{ status === 'ready' && people.length === 0 ? (
					<p>{ __( 'No people found.', 'cortext' ) }</p>
				) : null }
				{ status === 'error' ? (
					<div role="alert">
						<p>{ __( "Couldn't load the people.", 'cortext' ) }</p>
						<Button
							variant="secondary"
							size="compact"
							onClick={ loadMore }
						>
							{ __( 'Try again', 'cortext' ) }
						</Button>
					</div>
				) : null }
			</div>
		</div>
	);
}
