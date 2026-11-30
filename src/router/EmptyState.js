import { Button } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { useNavigate } from '@tanstack/react-router';

import useSeedSampleContent from '../hooks/useSeedSampleContent';
import { SETTINGS_IMPORT_URI } from './useResolveEntity';
import { canManageCortextSettings } from '../settings';

// Two empty-state faces share one pane. With content present, this is the
// "nothing selected" placeholder. On a fresh install with no documents at all,
// it becomes the onboarding surface that offers sample content. The CTA is
// driven purely by `isWorkspaceEmpty`, so it disappears on its own once the
// first document exists; there is no persisted "onboarding done" flag.
export default function EmptyState( { isWorkspaceEmpty = false } ) {
	const { seed, isSeeding, error } = useSeedSampleContent();
	const navigate = useNavigate();
	// Sample content touches the whole site, so only administrators add it.
	const canAddDemoContent = canManageCortextSettings();

	if ( ! isWorkspaceEmpty ) {
		return (
			<div className="cortext-canvas__empty">
				<p>{ __( 'Choose something to edit.', 'cortext' ) }</p>
			</div>
		);
	}

	return (
		<div className="cortext-canvas__empty">
			<h2 className="cortext-canvas__empty-title">
				{ __( 'Your workspace is empty', 'cortext' ) }
			</h2>
			<p className="cortext-canvas__empty-text">
				{ canAddDemoContent
					? __(
							'Add some demo collections and documents to see how Cortext works, bring your stuff from Notion, or create your first collection from scratch.',
							'cortext'
					  )
					: __(
							'Import your pages from Notion, or create your first document or collection from the sidebar.',
							'cortext'
					  ) }
			</p>
			<div className="cortext-canvas__empty-actions">
				{ canAddDemoContent && (
					<Button
						variant="primary"
						isBusy={ isSeeding }
						disabled={ isSeeding }
						onClick={ seed }
					>
						{ isSeeding
							? __( 'Adding demo content…', 'cortext' )
							: __( 'Add demo content', 'cortext' ) }
					</Button>
				) }
				<Button
					variant={ canAddDemoContent ? 'secondary' : 'primary' }
					onClick={ () =>
						navigate( {
							to: '/$',
							params: { _splat: SETTINGS_IMPORT_URI },
						} )
					}
				>
					{ __( 'Import from Notion', 'cortext' ) }
				</Button>
			</div>
			{ error && (
				<p className="cortext-canvas__empty-error" role="alert">
					{ error }
				</p>
			) }
		</div>
	);
}
