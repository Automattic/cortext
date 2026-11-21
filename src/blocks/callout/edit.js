import { __ } from '@wordpress/i18n';
import {
	BlockControls,
	useBlockProps,
	useInnerBlocksProps,
} from '@wordpress/block-editor';
import {
	Button,
	MenuGroup,
	MenuItem,
	ToolbarButton,
	ToolbarDropdownMenu,
	ToolbarGroup,
} from '@wordpress/components';
import { check, tip } from '@wordpress/icons';

import DocumentIcon from '../../components/DocumentIcon';
import { IconPicker } from '../../components/DocumentIdentityControls';
import { CALLOUT_COLORS, calloutColorClass } from './constants';

const TEMPLATE = [ [ 'core/paragraph' ] ];
const ICON_SIZE = 24;

// The picker speaks the document icon's JSON string; the block stores the
// decoded object so imported block markup stays readable.
function encodeIcon( icon ) {
	return icon ? JSON.stringify( icon ) : '';
}

function decodeIcon( value ) {
	try {
		return value ? JSON.parse( value ) : null;
	} catch {
		return null;
	}
}

function Swatch( { color } ) {
	return (
		<span
			className={ `cortext-callout-swatch ${ calloutColorClass(
				color
			) }` }
			aria-hidden="true"
		/>
	);
}

export default function Edit( { attributes, setAttributes } ) {
	const { icon, color } = attributes;
	const value = encodeIcon( icon );
	const onIconChange = ( next ) =>
		setAttributes( { icon: decodeIcon( next ) } );

	const blockProps = useBlockProps( {
		className: calloutColorClass( color ),
	} );
	const innerBlocksProps = useInnerBlocksProps(
		{ className: 'wp-block-cortext-callout__content' },
		{
			template: TEMPLATE,
			// Put the caret in the paragraph right away, so typing after a
			// slash insert lands inside the callout.
			templateInsertUpdatesSelection: true,
		}
	);

	return (
		<>
			<BlockControls group="block">
				<ToolbarGroup>
					<IconPicker
						value={ value }
						onChange={ onIconChange }
						renderToggle={ ( { onToggle } ) => (
							<ToolbarButton
								icon={
									icon ? (
										<DocumentIcon
											icon={ value }
											size={ 20 }
										/>
									) : (
										tip
									)
								}
								label={
									icon
										? __( 'Change icon', 'cortext' )
										: __( 'Add icon', 'cortext' )
								}
								onClick={ onToggle }
							/>
						) }
					/>
					<ToolbarDropdownMenu
						icon={ <Swatch color={ color } /> }
						label={ __( 'Color', 'cortext' ) }
					>
						{ ( { onClose } ) => (
							<MenuGroup label={ __( 'Color', 'cortext' ) }>
								{ CALLOUT_COLORS.map( ( option ) => (
									<MenuItem
										key={ option.name }
										role="menuitemradio"
										isSelected={ option.name === color }
										icon={
											option.name === color ? check : null
										}
										iconPosition="right"
										onClick={ () => {
											setAttributes( {
												color: option.name,
											} );
											onClose();
										} }
									>
										<Swatch color={ option.name } />
										{ option.label }
									</MenuItem>
								) ) }
							</MenuGroup>
						) }
					</ToolbarDropdownMenu>
				</ToolbarGroup>
			</BlockControls>
			<div { ...blockProps }>
				{ icon && (
					<div className="wp-block-cortext-callout__icon">
						<IconPicker
							value={ value }
							onChange={ onIconChange }
							renderToggle={ ( { onToggle } ) => (
								<Button
									className="wp-block-cortext-callout__icon-button"
									label={ __( 'Change icon', 'cortext' ) }
									onClick={ onToggle }
								>
									<DocumentIcon
										icon={ value }
										size={ ICON_SIZE }
									/>
								</Button>
							) }
						/>
					</div>
				) }
				<div { ...innerBlocksProps } />
			</div>
		</>
	);
}
