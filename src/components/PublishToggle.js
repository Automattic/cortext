import { __ } from '@wordpress/i18n';
import { Button } from '@wordpress/components';
import { useViewportMatch } from '@wordpress/compose';
import { useCallback, useState } from '@wordpress/element';
import { check, globe, link as linkIcon } from '@wordpress/icons';

import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';
import './PublishToggle.scss';

const SAVING_SHOWN_AFTER_MS = 300;

/**
 * Presentational publish toggle. Source-agnostic so it can be reused for
 * pages (editor store) and collections (core-data) by thin wrappers.
 *
 * @param {Object}    props
 * @param {boolean}   props.isPublic           Current public state.
 * @param {boolean}   props.isSaving           Ignores clicks while saving, and
 *                                             looks disabled when a save runs long.
 * @param {?string}   props.link               Public link, when applicable.
 * @param {Function}  props.onToggle           Called to flip public state.
 * @param {?Function} props.onRequestUnpublish When set, clicking while public
 *                                             calls this instead of onToggle so
 *                                             the wrapper can interpose a
 *                                             confirmation dialog.
 * @param {boolean}   props.disabled           Disables write actions.
 * @param {?Object}   props.unavailable        Button props that disable both
 *                                             and say why.
 */
export default function PublishToggle( {
	disabled = false,
	isPublic,
	isSaving,
	link = null,
	onToggle,
	onRequestUnpublish = null,
	unavailable,
} ) {
	const [ copied, setCopied ] = useState( false );
	// Narrow screens leave no room for a second label in the bar.
	const isNarrow = useViewportMatch( 'medium', '<' );
	const copyLabel = copied
		? __( 'Copied!', 'cortext' )
		: __( 'Copy link', 'cortext' );
	// Autosaves run every few seconds while someone types. The toggle ignores
	// clicks during any save, but only looks disabled when a save takes long
	// enough to notice, so it doesn't blink on each autosave.
	const isSavingShown = useDelayedFlag(
		isSaving,
		SAVING_SHOWN_AFTER_MS,
		SKELETON_MIN_VISIBLE_MS
	);

	const handleClick = useCallback( () => {
		if ( disabled || isSaving ) {
			return;
		}
		if ( isPublic && onRequestUnpublish ) {
			onRequestUnpublish();
			return;
		}
		onToggle();
	}, [ disabled, isPublic, isSaving, onRequestUnpublish, onToggle ] );

	const copyLink = useCallback( async () => {
		if ( link && ! disabled ) {
			await navigator.clipboard.writeText( link );
			setCopied( true );
			setTimeout( () => setCopied( false ), 2000 );
		}
	}, [ disabled, link ] );

	return (
		<div className="cortext-publish-toggle">
			<Button
				icon={ globe }
				onClick={ handleClick }
				disabled={ isSavingShown || disabled }
				variant="tertiary"
				size="compact"
				isPressed={ isPublic }
				{ ...unavailable }
			>
				{ isPublic
					? __( 'Public', 'cortext' )
					: __( 'Publish', 'cortext' ) }
			</Button>
			{ isPublic && link ? (
				<Button
					className="cortext-publish-toggle__copy"
					onClick={ copyLink }
					disabled={ disabled }
					size="compact"
					{ ...( isNarrow
						? {
								icon: copied ? check : linkIcon,
								label: copyLabel,
						  }
						: {} ) }
					{ ...unavailable }
				>
					{ isNarrow ? null : copyLabel }
				</Button>
			) : null }
		</div>
	);
}
