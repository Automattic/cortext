import { lazy, Suspense, useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { download, Icon, page, table } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import Character from '../components/Character';
import { TopBarActionsFill } from '../components/WorkspaceTopBar';
import { useCreateDocument } from '../documents/actions';
import useSeedSampleContent from '../hooks/useSeedSampleContent';
import { computeDocumentUri, SETTINGS_IMPORT_URI } from './useResolveEntity';
import { canManageCortextSettings } from '../settings';
import { useAppearanceState } from '../theming/appearanceStore';

const SamplePage = lazy( () =>
	import( '../components/appearance/SamplePage' )
);

const choiceAt = ( event ) =>
	event.target.closest( '[data-choice]' )?.dataset.choice;

// Two empty-state faces share one pane. With content present, this is the
// "nothing selected" placeholder. On a fresh install with no documents at all,
// it offers the ways to start: demo content, a Notion import or a blank
// document. The choice is driven purely by `isWorkspaceEmpty`, so it
// disappears on its own once the first document exists; there is no persisted
// "onboarding done" flag.
export default function EmptyState( {
	isActive = true,
	isWorkspaceEmpty = false,
	isFindingHome = false,
} ) {
	const { seed, isSeeding, error } = useSeedSampleContent();
	const create = useCreateDocument();
	const navigate = useNavigate();
	const [ isCreating, setIsCreating ] = useState( false );
	const [ createError, setCreateError ] = useState( '' );
	const [ hovered, setHovered ] = useState();
	const [ focused, setFocused ] = useState();
	const { isWelcoming } = useAppearanceState();

	// The pane stays mounted behind the new document, so it's done creating once
	// it's out of sight. Until then, another click would create a second one.
	useEffect( () => {
		if ( ! isActive ) {
			setIsCreating( false );
		}
	}, [ isActive ] );

	// On the way to a document: nothing to say yet.
	if ( isFindingHome ) {
		return <div className="cortext-canvas__empty" />;
	}

	if ( ! isWorkspaceEmpty ) {
		return (
			<div className="cortext-canvas__empty">
				<p>{ __( 'Choose something to edit.', 'cortext' ) }</p>
			</div>
		);
	}

	// The first visit's setup shows how each look sits on the app, and here
	// there's no document yet to see it on.
	if ( isWelcoming ) {
		return (
			<div className="cortext-canvas__empty-sample">
				<TopBarActionsFill>
					<span className="cortext-canvas__empty-sample-label">
						{ __( 'Sample', 'cortext' ) }
					</span>
				</TopBarActionsFill>
				<Suspense fallback={ null }>
					<SamplePage />
				</Suspense>
			</div>
		);
	}

	const startBlank = async () => {
		setCreateError( '' );
		setIsCreating( true );
		try {
			const created = await create();
			navigate( {
				to: '/$',
				params: { _splat: computeDocumentUri( created ) },
			} );
		} catch ( err ) {
			setCreateError(
				err?.message || __( "Couldn't create a document.", 'cortext' )
			);
			setIsCreating( false );
		}
	};

	const choices = [
		// Sample content touches the whole site, so only administrators add it.
		canManageCortextSettings() && {
			id: 'demo',
			icon: table,
			label: isSeeding
				? __( 'Adding demo content…', 'cortext' )
				: __( 'Explore a demo', 'cortext' ),
			isBusy: isSeeding,
			onClick: seed,
		},
		{
			id: 'notion',
			icon: download,
			label: __( 'Bring your Notion', 'cortext' ),
			onClick: () =>
				navigate( {
					to: '/$',
					params: { _splat: SETTINGS_IMPORT_URI },
				} ),
		},
		{
			id: 'blank',
			icon: page,
			label: __( 'Start blank', 'cortext' ),
			isBusy: isCreating,
			onClick: startBlank,
		},
	].filter( Boolean );
	const isWorking = isSeeding || isCreating;
	const looksAt =
		choices.find( ( { isBusy } ) => isBusy )?.id ?? hovered ?? focused;
	const shownError = error || createError;

	return (
		<div className="cortext-canvas__empty">
			<div className="cortext-canvas__empty-character">
				<Character
					state="choosing"
					choice={ looksAt }
					options={ choices.map( ( { id } ) => id ) }
				/>
			</div>
			<h2 className="cortext-canvas__empty-title">
				{ __( 'How would you like to start?', 'cortext' ) }
			</h2>
			{ /* The character follows the pointer and the keyboard from here:
			   a disabled button can miss its own events. */ }
			<div
				className="cortext-canvas__empty-choices"
				onPointerOver={ ( event ) =>
					setHovered(
						event.pointerType === 'touch'
							? undefined
							: choiceAt( event )
					)
				}
				onPointerLeave={ () => setHovered( undefined ) }
				onFocus={ ( event ) => setFocused( choiceAt( event ) ) }
				onBlur={ () => setFocused( undefined ) }
			>
				{ choices.map( ( choice ) => (
					<button
						key={ choice.id }
						type="button"
						data-choice={ choice.id }
						className={ `cortext-canvas__empty-choice is-${ choice.id }` }
						aria-busy={ choice.isBusy || undefined }
						disabled={ isWorking }
						onClick={ choice.onClick }
					>
						<span className="cortext-canvas__empty-choice-icon">
							<Icon icon={ choice.icon } />
						</span>
						{ choice.label }
					</button>
				) ) }
			</div>
			{ shownError && (
				<p className="cortext-canvas__empty-error" role="alert">
					{ shownError }
				</p>
			) }
		</div>
	);
}
