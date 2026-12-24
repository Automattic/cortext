import { Button } from '@wordpress/components';
import { useEffect, useRef } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

const SWIPE_PX = 30;

/**
 * The top of History over a phone's document: a tap or a swipe down folds
 * it. It takes focus as History opens, since the button that opened it goes.
 *
 * @param {Object}   props
 * @param {Function} props.onClose Folds the list.
 */
export default function RevisionHistoryHandle( { onClose } ) {
	const ref = useRef();
	const startRef = useRef( 0 );
	useEffect( () => ref.current?.focus(), [] );
	return (
		<Button
			ref={ ref }
			className="cortext-revision-history__handle"
			aria-label={ __( 'History, hide the list', 'cortext' ) }
			onClick={ onClose }
			onPointerDown={ ( event ) => {
				startRef.current = event.clientY;
				event.currentTarget.setPointerCapture( event.pointerId );
			} }
			onPointerUp={ ( event ) => {
				if ( event.clientY - startRef.current > SWIPE_PX ) {
					onClose();
				}
			} }
		>
			{ __( 'History', 'cortext' ) }
		</Button>
	);
}
