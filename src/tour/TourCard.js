import { Button, ExternalLink } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { close } from '@wordpress/icons';

export const TOUR_TITLE_ID = 'cortext-tour-title';
export const TOUR_BODY_ID = 'cortext-tour-body';

// What a step says and the ways out of it.
export default function TourCard( { step, onNext, onBack, onClose, onSkip } ) {
	const link = step.link?.();
	const Settings = step.settings;
	return (
		<div className="cortext-tour__card">
			<div className="cortext-tour__header">
				<h2 id={ TOUR_TITLE_ID } className="cortext-tour__title">
					{ step.title() }
				</h2>
				{ onClose && (
					<Button
						className="cortext-tour__close"
						size="small"
						icon={ close }
						label={ __( 'Close this tip', 'cortext' ) }
						onClick={ onClose }
					/>
				) }
			</div>
			<p id={ TOUR_BODY_ID } className="cortext-tour__body">
				{ step.body() }
			</p>
			{ Settings && (
				<div className="cortext-tour__settings-wrapper">
					<Settings />
				</div>
			) }
			{ link && (
				<p className="cortext-tour__link">
					<ExternalLink href={ link.href }>
						{ link.label }
					</ExternalLink>
				</p>
			) }
			<div className="cortext-tour__actions">
				<Button
					className="cortext-tour__skip"
					variant="link"
					onClick={ onSkip }
				>
					{ __( 'Skip the tour', 'cortext' ) }
				</Button>
				<div className="cortext-tour__nav">
					{ onBack && (
						<Button
							variant="tertiary"
							size="compact"
							onClick={ onBack }
						>
							{ __( 'Back', 'cortext' ) }
						</Button>
					) }
					<Button variant="primary" size="compact" onClick={ onNext }>
						{ step.nextLabel?.() ?? __( 'Next', 'cortext' ) }
					</Button>
				</div>
			</div>
		</div>
	);
}
