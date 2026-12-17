import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { download, Icon, page, table } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import UsageStatsToggle from '../components/UsageStatsToggle';
import { useCreateDocument } from '../documents/actions';
import {
	notifyProductEvent,
	WORKSPACE_STARTED_EVENT,
} from '../hooks/productEvents';
import useSeedSampleContent from '../hooks/useSeedSampleContent';
import { canChangeUsageStats, getUsageStats } from '../settings';
import { computeDocumentUri, SETTINGS_IMPORT_URI } from './useResolveEntity';

// Two empty-state faces share one pane. With content present, this is the
// "nothing selected" placeholder. On a fresh install with no documents at all,
// it offers the ways to start: demo content, a Notion import or a blank
// document. The choice is driven purely by `isWorkspaceEmpty`, so it
// disappears on its own once the first document exists; there is no persisted
// "onboarding done" flag.
export default function EmptyState( {
	isWorkspaceEmpty = false,
	isFindingHome = false,
} ) {
	const { seed, isSeeding, error } = useSeedSampleContent();
	const create = useCreateDocument();
	const navigate = useNavigate();
	const [ isCreating, setIsCreating ] = useState( false );
	const [ createError, setCreateError ] = useState( '' );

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
		{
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
	];
	const isWorking = isSeeding || isCreating;
	const shownError = error || createError;

	return (
		<div className="cortext-canvas__empty">
			<h2 className="cortext-canvas__empty-title">
				{ __( 'How would you like to start?', 'cortext' ) }
			</h2>
			<div className="cortext-canvas__empty-choices">
				{ choices.map( ( choice ) => (
					<button
						key={ choice.id }
						type="button"
						className={ `cortext-canvas__empty-choice is-${ choice.id }` }
						aria-busy={ choice.isBusy || undefined }
						disabled={ isWorking }
						onClick={ () => {
							notifyProductEvent( WORKSPACE_STARTED_EVENT );
							choice.onClick();
						} }
					>
						<span className="cortext-canvas__empty-choice-icon">
							<Icon icon={ choice.icon } />
						</span>
						{ choice.label }
					</button>
				) ) }
			</div>
			{ /* Asked before the choice, so the first steps count when it's on. */ }
			{ canChangeUsageStats() && ! getUsageStats().decided && (
				<div className="cortext-canvas__empty-usage-stats">
					<UsageStatsToggle />
				</div>
			) }
			{ shownError && (
				<p className="cortext-canvas__empty-error" role="alert">
					{ shownError }
				</p>
			) }
		</div>
	);
}
