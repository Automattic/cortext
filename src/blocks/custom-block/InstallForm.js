import { __, sprintf } from '@wordpress/i18n';
import { Button, Notice, TextControl } from '@wordpress/components';
import { useState } from '@wordpress/element';

import { checkBlock, installBlock } from './library';

// What the block will read, before any of its code runs here. An update shows
// what it asks for that the installed version didn't.
export function BlockReview( { block, installed, onDone, onCancel } ) {
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( '' );
	const known = installed?.properties.map( ( { key } ) => key ) ?? [];
	const asked = installed
		? block.properties.filter( ( { key } ) => ! known.includes( key ) )
		: block.properties;

	const install = async () => {
		setIsSaving( true );
		setError( '' );
		try {
			onDone( await installBlock( block ) );
		} catch ( apiError ) {
			setError( apiError.message );
			setIsSaving( false );
		}
	};

	return (
		<div className="cortext-custom-block-review">
			<strong>{ `${ block.title } ${ block.version }` }</strong>
			<p>{ block.description }</p>
			{ ! installed && (
				<p className="cortext-custom-block-source">{ block.source }</p>
			) }
			{ asked.length > 0 && (
				<>
					<p>
						{ installed
							? __(
									'This version can also read a property you pick for:',
									'cortext'
							  )
							: __(
									'It reads the titles in one collection, and a property you pick for:',
									'cortext'
							  ) }
					</p>
					<ul>
						{ asked.map( ( { key, label, required } ) => (
							<li key={ key }>
								{ required
									? label
									: sprintf(
											/* translators: %s: name of a property the block can read. */
											__( '%s (optional)', 'cortext' ),
											label
									  ) }
							</li>
						) ) }
					</ul>
				</>
			) }
			<p>
				{ __(
					'It can’t change anything or read the rest of your documents.',
					'cortext'
				) }
			</p>
			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) }
			<div className="cortext-custom-block-review__actions">
				<Button
					__next40pxDefaultSize
					variant="primary"
					isBusy={ isSaving }
					disabled={ isSaving }
					onClick={ install }
				>
					{ installed
						? __( 'Update block', 'cortext' )
						: __( 'Add block', 'cortext' ) }
				</Button>
				<Button
					__next40pxDefaultSize
					variant="tertiary"
					onClick={ onCancel }
				>
					{ __( 'Cancel', 'cortext' ) }
				</Button>
			</div>
		</div>
	);
}

export default function InstallForm( { onDone } ) {
	const [ url, setUrl ] = useState( '' );
	const [ isChecking, setIsChecking ] = useState( false );
	const [ found, setFound ] = useState( null );
	const [ error, setError ] = useState( '' );

	if ( found ) {
		return (
			<BlockReview
				{ ...found }
				onDone={ onDone }
				onCancel={ () => setFound( null ) }
			/>
		);
	}

	const onSubmit = async ( event ) => {
		event.preventDefault();
		setIsChecking( true );
		setError( '' );
		try {
			setFound( await checkBlock( url.trim() ) );
		} catch ( apiError ) {
			setError( apiError.message );
		} finally {
			setIsChecking( false );
		}
	};

	return (
		<form className="cortext-custom-block-install" onSubmit={ onSubmit }>
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				type="url"
				label={ __( 'Add a block from a link', 'cortext' ) }
				placeholder="https://"
				value={ url }
				onChange={ setUrl }
			/>
			<Button
				__next40pxDefaultSize
				variant="secondary"
				type="submit"
				isBusy={ isChecking }
				disabled={ isChecking || ! url.trim() }
			>
				{ __( 'Check link', 'cortext' ) }
			</Button>
			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) }
		</form>
	);
}
