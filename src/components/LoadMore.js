import { Button, Spinner } from '@wordpress/components';
import { useEffect, useLayoutEffect, useRef } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import './LoadMore.scss';
import useDelayedFlag from '../hooks/useDelayedFlag';

// Starts a little before the end shows, so scrolling rarely has to wait.
const AHEAD = '600px';
// Most parts load before this, so nothing blinks.
const SPINNER_DELAY = 400;

/**
 * Stands where a list has more that isn't loaded yet, and asks for it when it
 * comes into view. The button is for whoever doesn't scroll there, and for
 * trying again.
 *
 * @param {Object}   props
 * @param {string}   [props.className] Class for the wrapper.
 * @param {string}   props.label       Button's name for screen readers.
 * @param {boolean}  props.isLoading   Whether the next part is on its way.
 * @param {boolean}  props.hasFailed   Whether it couldn't load.
 * @param {boolean}  [props.isManual]  Whether to wait for a click.
 * @param {*}        props.after       Changes with each part and each read of
 *                                     the view, to look again.
 * @param {Function} props.onLoad      Asks for the next part.
 */
export default function LoadMore( {
	className = '',
	label,
	isLoading,
	hasFailed,
	isManual = false,
	after,
	onLoad,
} ) {
	const ref = useRef( null );
	const onLoadRef = useRef( onLoad );
	onLoadRef.current = onLoad;
	const showSpinner = useDelayedFlag( isLoading, SPINNER_DELAY );
	const isWaiting = ! isLoading && ! hasFailed && ! isManual;

	useEffect( () => {
		const node = ref.current;
		// The canvas is a frame with a window of its own.
		const doc = node?.ownerDocument;
		const Observer = doc?.defaultView?.IntersectionObserver;
		if ( ! isWaiting || ! Observer ) {
			return undefined;
		}
		const observer = new Observer(
			( entries ) => {
				if ( entries.some( ( entry ) => entry.isIntersecting ) ) {
					onLoadRef.current();
				}
			},
			{ root: doc, rootMargin: AHEAD }
		);
		observer.observe( node );
		return () => observer.disconnect();
	}, [ isWaiting, after ] );

	// The last part takes the button away. Someone who pressed it goes on from
	// the card before it.
	useLayoutEffect( () => {
		const node = ref.current;
		return () => {
			if ( node.contains( node.ownerDocument.activeElement ) ) {
				node.previousElementSibling
					?.querySelector( 'button, a' )
					?.focus();
			}
		};
	}, [] );

	return (
		<div ref={ ref } className={ `cortext-load-more ${ className }` }>
			{ hasFailed ? (
				<span role="status">
					{ __( "Couldn't load more.", 'cortext' ) }
				</span>
			) : null }
			<Button
				size="compact"
				variant="tertiary"
				disabled={ isLoading }
				accessibleWhenDisabled
				aria-label={ hasFailed ? undefined : label }
				onClick={ onLoad }
			>
				{ hasFailed
					? __( 'Retry', 'cortext' )
					: __( 'Load more', 'cortext' ) }
			</Button>
			{ showSpinner ? <Spinner /> : null }
		</div>
	);
}
