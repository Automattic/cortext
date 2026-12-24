import { __, sprintf } from '@wordpress/i18n';
import { Tooltip } from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { humanTimeDiff } from '@wordpress/date';
import { lock } from '@wordpress/icons';

import MovingIcon from './MovingIcon';
import useLockMotion from '../hooks/useLockMotion';

import './FrozenBadge.scss';

function useFrozenLabel( frozen ) {
	const currentUserId = useSelect(
		( select ) => select( coreStore ).getCurrentUser()?.id ?? null,
		[]
	);
	if ( ! frozen?.frozen_at ) {
		return __( 'Locked', 'cortext' );
	}
	const ago = humanTimeDiff( frozen.frozen_at );
	const by = frozen.frozen_by;
	if ( ! by?.name ) {
		return sprintf(
			/* translators: %s: how long ago the document was locked, e.g. "2 hours ago" */
			__( 'Locked %s', 'cortext' ),
			ago
		);
	}
	if ( by.id === currentUserId ) {
		return sprintf(
			/* translators: %s: how long ago the document was locked, e.g. "2 hours ago" */
			__( 'Locked %s by you', 'cortext' ),
			ago
		);
	}
	return sprintf(
		/* translators: 1: how long ago the document was locked, e.g. "2 hours ago", 2: name of who locked it */
		__( 'Locked %1$s by %2$s', 'cortext' ),
		ago,
		by.name
	);
}

function LockedBadge( { className, frozen, isFocusable, children } ) {
	const label = useFrozenLabel( frozen );
	return (
		<Tooltip text={ label }>
			<span
				className={ className }
				role="img"
				aria-label={ label }
				// Focusable so keyboard users can read who locked it.
				tabIndex={ isFocusable ? 0 : undefined }
			>
				{ children }
			</span>
		</Tooltip>
	);
}

/**
 * "Locked" indicator for a frozen document, with who locked it and when in a
 * tooltip. Its lock closes when the document is locked. Once it's unlocked, the
 * lock opens and the indicator goes; it renders nothing after that.
 *
 * @param {Object}  props
 * @param {?number} props.documentId Document ID.
 * @param {?Object} props.frozen     The document's `cortext_frozen` field.
 * @param {boolean} props.showLabel  Show the "Locked" text next to the icon.
 */
export default function FrozenBadge( {
	documentId,
	frozen,
	showLabel = false,
} ) {
	const motion = useLockMotion( documentId, Boolean( frozen ) );
	if ( ! frozen && ! motion ) {
		return null;
	}
	const className =
		'cortext-frozen-badge' +
		( showLabel ? ' cortext-frozen-badge--labeled' : '' );
	const content = (
		<>
			<MovingIcon icon={ lock } motion={ motion } size={ 16 } />
			{ showLabel && (
				<span aria-hidden="true">{ __( 'Locked', 'cortext' ) }</span>
			) }
		</>
	);
	return frozen ? (
		<LockedBadge
			className={ className }
			frozen={ frozen }
			isFocusable={ showLabel }
		>
			{ content }
		</LockedBadge>
	) : (
		<span className={ `${ className } is-leaving` } aria-hidden="true">
			{ content }
		</span>
	);
}
