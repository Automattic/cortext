<?php
/**
 * Finds the conflict markers Git leaves in a file it couldn't merge.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

final class GitConflicts {

	/**
	 * Whether text holds an unresolved merge: a `<<<<<<<` line and a
	 * `>>>>>>>` line after it, outside code fences, where such lines can be
	 * examples.
	 *
	 * @param string $text File contents.
	 */
	public static function has_markers( string $text ): bool {
		$fence  = null;
		$opened = false;
		foreach ( preg_split( '/\r\n|\r|\n/', $text ) as $line ) {
			if ( null === $fence && preg_match( '/^ {0,3}(`{3,}|~{3,})/', $line, $match ) ) {
				$fence = $match[1];
				continue;
			}
			if ( null !== $fence ) {
				if ( preg_match( '/^ {0,3}' . preg_quote( $fence[0], '/' ) . '{' . strlen( $fence ) . ',}\s*$/', $line ) ) {
					$fence = null;
				}
				continue;
			}
			if ( str_starts_with( $line, '<<<<<<<' ) ) {
				$opened = true;
			} elseif ( $opened && str_starts_with( $line, '>>>>>>>' ) ) {
				return true;
			}
		}
		return false;
	}
}
