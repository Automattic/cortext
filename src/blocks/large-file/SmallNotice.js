import { __, sprintf } from '@wordpress/i18n';
import { Button, Placeholder } from '@wordpress/components';

import { canShowInFolder, describeLargeFile, showInFolder } from './largeFile';

// The notice in a line, for a cover and for files that aren't images.
export default function SmallNotice( { file, label, icon } ) {
	const { path, name, megabytes } = describeLargeFile( file );
	return (
		<Placeholder
			className="cortext-large-file is-line"
			icon={ icon }
			label={ label }
		>
			<span>
				{ sprintf(
					/* translators: 1: File name. 2: Size in megabytes. */
					__( '%1$s, %2$d MB.', 'cortext' ),
					name,
					megabytes
				) }{ ' ' }
				{ canShowInFolder() && (
					<Button
						variant="link"
						onClick={ () => showInFolder( path ) }
					>
						{ __( 'Show in folder', 'cortext' ) }
					</Button>
				) }
			</span>
		</Placeholder>
	);
}
