import { Button, Modal, Notice } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import './configs';
import { getSourceConfig } from './registry';

import './sources.scss';

const NO_CONFIG = {};

// The settings step of a source: its registered `Config`, or a note that it
// can't be set up here yet.
export function SourceConfigStep( { source, config, onChange } ) {
	const step = getSourceConfig( source.type );
	if ( ! step ) {
		return (
			<p>
				{ sprintf(
					/* translators: %s: source name, like "GitHub issues". */
					__(
						'%s can’t be set up from here yet. Hang tight, it’s on its way.',
						'cortext'
					),
					source.name
				) }
			</p>
		);
	}
	const { Config } = step;
	return <Config config={ config } onChange={ onChange } />;
}

/**
 * Whether the settings of a source are complete enough to create the
 * collection. Never for a source with no settings step.
 *
 * @param {?Object} source `{ type }` of the picked source.
 * @param {Object}  config Settings so far.
 * @return {boolean} True when the collection can be created.
 */
export function isSourceConfigReady( source, config ) {
	const step = source ? getSourceConfig( source.type ) : null;
	return Boolean( step && step.isReady( config ) );
}

// Creates a synced collection: pick a source, set it up, create.
export default function SyncedCollectionModal( {
	sources,
	onCreate,
	onClose,
} ) {
	const [ picked, setPicked ] = useState(
		sources.length === 1 ? sources[ 0 ] : null
	);
	const [ config, setConfig ] = useState( NO_CONFIG );
	const [ isCreating, setIsCreating ] = useState( false );
	const [ error, setError ] = useState( null );

	const pick = ( source ) => {
		setPicked( source );
		setConfig( NO_CONFIG );
		setError( null );
	};
	const create = async () => {
		setIsCreating( true );
		setError( null );
		try {
			await onCreate( { type: picked.type, config } );
			onClose();
		} catch ( err ) {
			setError(
				err?.message ??
					__( 'Couldn’t create the synced collection.', 'cortext' )
			);
			setIsCreating( false );
		}
	};

	return (
		<Modal
			title={ __( 'New synced collection', 'cortext' ) }
			className="cortext-synced-collection-modal"
			onRequestClose={ onClose }
			size="medium"
		>
			{ picked ? (
				<>
					<SourceConfigStep
						source={ picked }
						config={ config }
						onChange={ setConfig }
					/>
					{ error ? (
						<Notice status="error" isDismissible={ false }>
							{ error }
						</Notice>
					) : null }
					<div className="cortext-synced-collection-modal__actions">
						{ sources.length > 1 ? (
							<Button
								variant="tertiary"
								onClick={ () => pick( null ) }
								disabled={ isCreating }
								__next40pxDefaultSize
							>
								{ __( 'Back', 'cortext' ) }
							</Button>
						) : null }
						<Button
							variant="primary"
							onClick={ create }
							isBusy={ isCreating }
							disabled={
								isCreating ||
								! isSourceConfigReady( picked, config )
							}
							accessibleWhenDisabled
							__next40pxDefaultSize
						>
							{ __( 'Create', 'cortext' ) }
						</Button>
					</div>
				</>
			) : (
				<>
					<p>
						{ __(
							'Pick where its documents come from. They stay up to date, and the properties you add stay yours.',
							'cortext'
						) }
					</p>
					<div className="cortext-synced-collection-modal__sources">
						{ sources.map( ( source ) => (
							<Button
								key={ source.type }
								variant="secondary"
								onClick={ () => pick( source ) }
								__next40pxDefaultSize
							>
								{ source.name }
							</Button>
						) ) }
					</div>
				</>
			) }
		</Modal>
	);
}
