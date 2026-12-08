import { __ } from '@wordpress/i18n';
import {
	BlockControls,
	useBlockProps,
	useInnerBlocksProps,
	useSettings,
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

const TEMPLATE = [ [ 'core/paragraph' ] ];
const ICON_SIZE = 24;

// The callout palette (registered in PHP) pairs each text color with a light
// `-tint` background. Core shows one list for both, so the toolbar menu splits
// them back into text and background groups. See
// tech-debt.md#td-color-palette-per-property.
const TINT_SUFFIX = '-tint';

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

function Swatch( { color, isText } ) {
	return (
		<span
			className="cortext-callout-swatch"
			style={ isText ? { color } : { backgroundColor: color } }
			aria-hidden="true"
		>
			{ isText ? 'A' : null }
		</span>
	);
}

function ColorItem( { label, isSelected, onClick, children } ) {
	return (
		<MenuItem
			role="menuitemradio"
			isSelected={ isSelected }
			icon={ isSelected ? check : null }
			iconPosition="right"
			onClick={ onClick }
		>
			{ children }
			{ label }
		</MenuItem>
	);
}

export default function Edit( { attributes, setAttributes, context } ) {
	const { icon, textColor, backgroundColor } = attributes;
	const value = encodeIcon( icon );
	const onIconChange = ( next ) =>
		setAttributes( { icon: decodeIcon( next ) } );

	// The menu lists the callout palette (core's "default" origin). The
	// sidebar can also apply theme or custom colors, so the current color is
	// looked up in every origin.
	const [ customColors = [], themeColors = [], palette = [] ] = useSettings(
		'color.palette.custom',
		'color.palette.theme',
		'color.palette.default'
	);
	const textColors = palette.filter(
		( { slug } ) => ! slug.endsWith( TINT_SUFFIX )
	);
	const backgroundColors = palette.filter( ( { slug } ) =>
		slug.endsWith( TINT_SUFFIX )
	);
	const current = [ ...customColors, ...themeColors, ...palette ].find(
		( { slug } ) => slug === ( backgroundColor ?? textColor )
	);

	// One color at a time, the way a callout carries a single color.
	const setColor = ( next ) =>
		setAttributes( {
			textColor: undefined,
			backgroundColor: undefined,
			...next,
		} );

	const blockProps = useBlockProps();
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
						showUpload
						postId={ context?.postId }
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
						icon={
							<Swatch
								color={ current?.color }
								isText={ ! backgroundColor && !! textColor }
							/>
						}
						label={ __( 'Color', 'cortext' ) }
					>
						{ ( { onClose } ) => {
							const pick = ( next ) => () => {
								setColor( next );
								onClose();
							};
							return (
								<>
									<MenuGroup>
										<ColorItem
											label={ __( 'Default', 'cortext' ) }
											isSelected={
												! textColor && ! backgroundColor
											}
											onClick={ pick( {} ) }
										>
											<Swatch />
										</ColorItem>
									</MenuGroup>
									<MenuGroup
										label={ __( 'Text', 'cortext' ) }
									>
										{ textColors.map( ( option ) => (
											<ColorItem
												key={ option.slug }
												label={ option.name }
												isSelected={
													option.slug === textColor
												}
												onClick={ pick( {
													textColor: option.slug,
												} ) }
											>
												<Swatch
													color={ option.color }
													isText
												/>
											</ColorItem>
										) ) }
									</MenuGroup>
									<MenuGroup
										label={ __( 'Background', 'cortext' ) }
									>
										{ backgroundColors.map( ( option ) => (
											<ColorItem
												key={ option.slug }
												label={ option.name }
												isSelected={
													option.slug ===
													backgroundColor
												}
												onClick={ pick( {
													backgroundColor:
														option.slug,
												} ) }
											>
												<Swatch
													color={ option.color }
												/>
											</ColorItem>
										) ) }
									</MenuGroup>
								</>
							);
						} }
					</ToolbarDropdownMenu>
				</ToolbarGroup>
			</BlockControls>
			<div { ...blockProps }>
				{ icon && (
					<div className="wp-block-cortext-callout__icon">
						<IconPicker
							value={ value }
							onChange={ onIconChange }
							showUpload
							postId={ context?.postId }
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
