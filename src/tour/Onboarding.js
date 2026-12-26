import { Button } from '@wordpress/components';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalUseDialog as useDialog,
} from '@wordpress/compose';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import BrandMark from '../components/BrandMark';
import UsageStatsToggle, {
	useSaveUsageStats,
} from '../components/UsageStatsToggle';
import {
	canChangeUsageStats,
	getUsageStats,
	hasSampleContent,
} from '../settings';
import TourSettings from './TourSettings';
import WelcomeCharacter from './WelcomeCharacter';

const TITLE_ID = 'cortext-onboarding-title';

const keepOpen = () => {};

// The pages for this person. Usage statistics are one choice for the whole
// site, so only someone who can make it sees that page, and only while nobody
// has.
function onboardingPages() {
	const pages = [
		{
			id: 'look',
			title: __( 'Welcome to Cortext', 'cortext' ),
			body: hasSampleContent()
				? __(
						'Everything you write and track, in one place. Pick a look, then poke around the demo content. Move its pages to Trash when you’re done with it.',
						'cortext'
				  )
				: __(
						'Everything you write and track, in one place. First, make it yours.',
						'cortext'
				  ),
			Content: TourSettings,
			note: __(
				'Find more palettes, or make your own, in Appearance in the sidebar.',
				'cortext'
			),
		},
	];
	if ( canChangeUsageStats() && ! getUsageStats().decided ) {
		pages.push( {
			id: 'stats',
			title: __( 'Help make Cortext better', 'cortext' ),
			body: __(
				'A few anonymous counts tell us what to fix first. You can change this anytime in Settings.',
				'cortext'
			),
			Content: UsageStatsToggle,
		} );
	}
	return pages;
}

// The first visit's setup, a page at a time over the whole window. Finishing
// it or leaving it for later lets the app and its tips through.
export default function Onboarding( { onFinish } ) {
	const [ pages ] = useState( onboardingPages );
	const [ index, setIndex ] = useState( 0 );
	const [ ref, dialogProps ] = useDialog( {
		focusOnMount: true,
		onClose: onFinish,
		__unstableOnClose: keepOpen,
	} );
	const { id, title, body, Content, note } = pages[ index ];
	const saveUsageStats = useSaveUsageStats();

	// Getting started from the statistics step keeps what the box shows, so the
	// site counts as decided even when nobody touched it. Leaving the setup for
	// later saves nothing.
	const getStarted = () => {
		if ( id === 'stats' ) {
			saveUsageStats( getUsageStats().enabled );
		}
		onFinish();
	};

	// Each step redraws the page, buttons included, so the keyboard goes to
	// the new title instead of falling out of the dialog.
	const titleRef = useRef();
	const firstStep = useRef( true );
	useEffect( () => {
		if ( firstStep.current ) {
			firstStep.current = false;
			return;
		}
		titleRef.current?.focus();
	}, [ index ] );

	// The app waits behind the setup: nothing there takes the keyboard, even
	// when the editor loads after it opens.
	useEffect( () => {
		const shell = document.querySelector( '.cortext-shell' );
		if ( ! shell ) {
			return undefined;
		}
		shell.inert = true;
		return () => {
			shell.inert = false;
		};
	}, [] );
	const isLast = index === pages.length - 1;

	return (
		<div
			ref={ ref }
			className="cortext-onboarding"
			role="dialog"
			aria-modal="true"
			aria-labelledby={ TITLE_ID }
			tabIndex={ -1 }
			{ ...dialogProps }
		>
			<div className="cortext-onboarding__page" key={ id }>
				{ id === 'look' ? (
					<div className="cortext-onboarding__mark">
						<WelcomeCharacter />
					</div>
				) : (
					<BrandMark className="cortext-onboarding__mark" />
				) }
				{ pages.length > 1 && (
					<p className="cortext-onboarding__progress">
						{ sprintf(
							/* translators: 1: current step, 2: number of steps. */
							__( 'Step %1$d of %2$d', 'cortext' ),
							index + 1,
							pages.length
						) }
					</p>
				) }
				<h1
					ref={ titleRef }
					id={ TITLE_ID }
					className="cortext-onboarding__title"
					tabIndex={ -1 }
				>
					{ title }
				</h1>
				<p className="cortext-onboarding__body">{ body }</p>
				<div className="cortext-onboarding__content">
					<Content />
				</div>
				{ note && <p className="cortext-onboarding__note">{ note }</p> }
				<div className="cortext-onboarding__actions">
					<Button
						className="cortext-onboarding__later"
						variant="link"
						onClick={ onFinish }
					>
						{ __( 'Set up later', 'cortext' ) }
					</Button>
					<div className="cortext-onboarding__nav">
						{ index > 0 && (
							<Button
								variant="tertiary"
								onClick={ () => setIndex( index - 1 ) }
							>
								{ __( 'Back', 'cortext' ) }
							</Button>
						) }
						<Button
							variant="primary"
							onClick={
								isLast
									? getStarted
									: () => setIndex( index + 1 )
							}
						>
							{ isLast
								? __( 'Get started', 'cortext' )
								: __( 'Continue', 'cortext' ) }
						</Button>
					</div>
				</div>
			</div>
		</div>
	);
}
