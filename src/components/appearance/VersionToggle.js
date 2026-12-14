import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';

// The versions of an interface or a document style, picked under it, as
// Doodle's handwriting: the entry itself under its `versionsDefault` name,
// then each version.
export default function VersionToggle( { entry, versions, value, onChange } ) {
	return (
		<div className="cortext-appearance__variants">
			<ToggleGroupControl
				label={ entry.versionsLabel }
				value={ value }
				onChange={ onChange }
				isBlock
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			>
				<ToggleGroupControlOption
					value={ entry.id }
					label={ entry.versionsDefault }
				/>
				{ versions.map( ( version ) => (
					<ToggleGroupControlOption
						key={ version.id }
						value={ version.id }
						label={ version.version }
					/>
				) ) }
			</ToggleGroupControl>
		</div>
	);
}
