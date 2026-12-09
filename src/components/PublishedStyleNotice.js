import { Notice } from '@wordpress/components';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import useAppearance from '../hooks/useAppearance';
import { updateAppearanceState } from '../theming/appearanceStore';

// Documents whose notice was dismissed, for this session.
const dismissed = new Set();

function styleLabel( id ) {
	return (
		( window.cortextBootstrap?.styles ?? [] ).find(
			( style ) => style.id === id
		)?.label ?? ''
	);
}

// Each person writes in their own document style. On a published document,
// when readers see another one, this says so over the canvas, with a way
// to show the document as they see it and back.
export default function PublishedStyleNotice( { postId } ) {
	const { style, store } = useAppearance();
	const [ , setRefresh ] = useState( 0 );
	const isPublished = useSelect(
		( select ) =>
			select( editorStore ).getEditedPostAttribute( 'status' ) ===
			'publish',
		[]
	);
	const { published, asPublished } = store;
	if (
		! isPublished ||
		published?.mode !== 'cortext' ||
		published.style === style ||
		dismissed.has( postId )
	) {
		return null;
	}

	const dismiss = () => {
		dismissed.add( postId );
		updateAppearanceState( { asPublished: false } );
		setRefresh( ( count ) => count + 1 );
	};

	return (
		<Notice
			className="cortext-canvas__notice"
			status="info"
			onRemove={ dismiss }
			actions={ [
				{
					label: asPublished
						? __( 'Show your style', 'cortext' )
						: __( 'Show as published', 'cortext' ),
					onClick: () =>
						updateAppearanceState( {
							asPublished: ! asPublished,
						} ),
					variant: 'link',
				},
			] }
		>
			{ asPublished
				? sprintf(
						/* translators: %s: document style name, like "Editorial". */
						__( 'Showing it as readers see it, in %s.', 'cortext' ),
						styleLabel( published.style )
				  )
				: sprintf(
						/* translators: 1: the reader's document style, 2: the published one. */
						__(
							'You’re writing in %1$s. Readers see %2$s.',
							'cortext'
						),
						styleLabel( style ),
						styleLabel( published.style )
				  ) }
		</Notice>
	);
}
