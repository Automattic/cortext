import { __, sprintf } from '@wordpress/i18n';
import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
	Notice,
	PanelBody,
	SelectControl,
} from '@wordpress/components';
import { useState } from '@wordpress/element';

import { BlockReview } from './InstallForm';
import { checkBlock, removeBlock, restorePreviousBlock } from './library';

export function DataPanel( { block, fields, matches, onChange } ) {
	return (
		<PanelBody title={ __( 'What it reads', 'cortext' ) }>
			{ block.properties.map( ( { key, label, types, required } ) => (
				<SelectControl
					__next40pxDefaultSize
					key={ key }
					label={ label }
					value={ matches[ key ] ?? '' }
					options={ [
						{
							value: '',
							label: required
								? __( 'Pick a property', 'cortext' )
								: __( 'None', 'cortext' ),
						},
						...fields
							.filter( ( { type } ) => types.includes( type ) )
							.map( ( field ) => ( {
								value: field.id,
								label: field.label,
							} ) ),
					] }
					onChange={ ( value ) => {
						const { [ key ]: previous, ...rest } = matches;
						onChange(
							value ? { ...rest, [ key ]: Number( value ) } : rest
						);
					} }
				/>
			) ) }
		</PanelBody>
	);
}

// These act on the block everywhere it's used, so only people who manage the
// site get them.
export function ManagePanel( { block } ) {
	const [ busy, setBusy ] = useState( '' );
	const [ found, setFound ] = useState( null );
	const [ notice, setNotice ] = useState( null );
	const [ isRemoving, setIsRemoving ] = useState( false );

	const run = async ( action, callback ) => {
		setBusy( action );
		setNotice( null );
		try {
			await callback();
		} catch ( { message } ) {
			setNotice( { status: 'error', message } );
		} finally {
			setBusy( '' );
		}
	};

	const check = () =>
		run( 'check', async () => {
			const result = await checkBlock( block.source );
			if ( result.block.hash === block.hash ) {
				setNotice( {
					status: 'info',
					message: __( 'You have the latest version.', 'cortext' ),
				} );
			} else {
				setFound( result );
			}
		} );

	return (
		<PanelBody title={ __( 'Block', 'cortext' ) }>
			<p className="cortext-custom-block-source">
				{ sprintf(
					/* translators: 1: block version. 2: address it came from. */
					__( 'Version %1$s, from %2$s', 'cortext' ),
					block.version,
					block.source
				) }
			</p>
			{ found ? (
				<BlockReview
					{ ...found }
					onDone={ () => setFound( null ) }
					onCancel={ () => setFound( null ) }
				/>
			) : (
				<div className="cortext-custom-block-manage">
					<Button
						__next40pxDefaultSize
						variant="secondary"
						isBusy={ busy === 'check' }
						disabled={ !! busy }
						onClick={ check }
					>
						{ __( 'Check for updates', 'cortext' ) }
					</Button>
					{ block.previousVersion && (
						<Button
							__next40pxDefaultSize
							variant="tertiary"
							isBusy={ busy === 'restore' }
							disabled={ !! busy }
							onClick={ () =>
								run( 'restore', () =>
									restorePreviousBlock( block.name )
								)
							}
						>
							{ sprintf(
								/* translators: %s: version number. */
								__( 'Switch to version %s', 'cortext' ),
								block.previousVersion
							) }
						</Button>
					) }
					<Button
						__next40pxDefaultSize
						variant="tertiary"
						isDestructive
						disabled={ !! busy }
						onClick={ () => setIsRemoving( true ) }
					>
						{ __( 'Remove from Cortext', 'cortext' ) }
					</Button>
				</div>
			) }
			{ notice && (
				<Notice status={ notice.status } isDismissible={ false }>
					{ notice.message }
				</Notice>
			) }
			<ConfirmDialog
				isOpen={ isRemoving }
				confirmButtonText={ __( 'Remove block', 'cortext' ) }
				onConfirm={ () => {
					setIsRemoving( false );
					run( 'remove', () => removeBlock( block.name ) );
				} }
				onCancel={ () => setIsRemoving( false ) }
			>
				{ __(
					'It stops working in every document that uses it. The collection stays as it is.',
					'cortext'
				) }
			</ConfirmDialog>
		</PanelBody>
	);
}
