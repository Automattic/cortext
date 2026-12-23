<?php
/**
 * The custom blocks installed on this site.
 *
 * A custom block is two files anyone can host: `cortext-block.json`, which
 * says what it is and which properties it reads, and one HTML page with
 * everything inline. Installing copies both here. The copy is what runs, so a
 * block keeps working when its host is down or the site is offline, and new
 * code only arrives when someone who manages the site accepts it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\CustomBlocks;

defined( 'ABSPATH' ) || exit;

use WP_Error;
use WP_Post;

final class Library {

	public const POST_TYPE = 'crtxt_custom_block';

	public const MANIFEST_FILE = 'cortext-block.json';

	/**
	 * Property types a block can ask for. Relations, people and files are
	 * left out: their values name other documents and accounts.
	 */
	public const PROPERTY_TYPES = array( 'text', 'number', 'select', 'multiselect', 'checkbox', 'date', 'datetime' );

	private const META_KEY = '_cortext_custom_block';

	private const MAX_BYTES = 262144;

	private const MAX_PROPERTIES = 8;

	public function register(): void {
		add_action( 'init', array( $this, 'register_post_type' ) );
	}

	/**
	 * A post type, so an export of the site carries its blocks.
	 */
	public function register_post_type(): void {
		register_post_type(
			self::POST_TYPE,
			array(
				'label'        => __( 'Custom blocks', 'cortext' ),
				'public'       => false,
				'show_in_rest' => false,
				'supports'     => array( 'title' ),
				'can_export'   => true,
			)
		);
	}

	/**
	 * Every installed block, without its code.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	public static function all(): array {
		$posts = get_posts(
			array(
				'post_type'      => self::POST_TYPE,
				'post_status'    => 'publish',
				'posts_per_page' => 100,
				'orderby'        => 'title',
				'order'          => 'ASC',
			)
		);
		return array_values( array_filter( array_map( array( self::class, 'summary' ), $posts ) ) );
	}

	/**
	 * The version of a block that runs.
	 *
	 * @param string $name Block name.
	 * @return array<string,mixed>|null
	 */
	public static function get( string $name ): ?array {
		$post = self::find( $name );
		return $post ? self::versions( $post )['current'] ?? null : null;
	}

	/**
	 * Reads a block from its address without installing it.
	 *
	 * @param string $url Folder that holds the manifest.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function fetch( string $url ): array|WP_Error {
		$base = trailingslashit( (string) preg_replace( '~(' . preg_quote( self::MANIFEST_FILE, '~' ) . ')?([?#].*)?$~', '', trim( $url ) ) );

		$json = self::download( $base . self::MANIFEST_FILE );
		if ( is_wp_error( $json ) ) {
			return $json;
		}
		$manifest = self::validate_manifest( json_decode( $json, true ) );
		if ( is_wp_error( $manifest ) ) {
			return $manifest;
		}
		$code = self::download( $base . $manifest['entry'] );
		if ( is_wp_error( $code ) ) {
			return $code;
		}

		return $manifest + array(
			'source' => $base,
			'code'   => $code,
			'hash'   => hash( 'sha256', wp_json_encode( $manifest ) . $code ),
		);
	}

	/**
	 * Installs a block, or updates it, keeping the version it replaces.
	 *
	 * @param string $url  Folder that holds the manifest.
	 * @param string $hash Hash of the version the person accepted.
	 * @return array<string,mixed>|WP_Error The installed block's summary.
	 */
	public static function install( string $url, string $hash ): array|WP_Error {
		$block = self::fetch( $url );
		if ( is_wp_error( $block ) ) {
			return $block;
		}
		if ( ! hash_equals( $block['hash'], $hash ) ) {
			return new WP_Error(
				'cortext_custom_block_changed',
				__( 'This block changed after you checked it. Check it again.', 'cortext' ),
				array( 'status' => 409 )
			);
		}

		$post    = self::find( $block['name'] );
		$current = $post ? self::versions( $post )['current'] ?? null : null;
		if ( $current && $current['source'] !== $block['source'] ) {
			return new WP_Error(
				'cortext_custom_block_name_taken',
				sprintf(
					/* translators: %s: address the installed block came from. */
					__( 'A block with this name is already installed from %s. Remove that one first.', 'cortext' ),
					$current['source']
				),
				array( 'status' => 409 )
			);
		}

		$post_id = $post ? $post->ID : wp_insert_post(
			array(
				'post_type'   => self::POST_TYPE,
				'post_status' => 'publish',
				'post_name'   => $block['name'],
				'post_title'  => $block['title'],
			),
			true
		);
		if ( is_wp_error( $post_id ) ) {
			return $post_id;
		}
		self::save( $post_id, $block, $current && $current['hash'] !== $block['hash'] ? $current : self::previous( $post ) );
		return self::summary( get_post( $post_id ) );
	}

	/**
	 * Goes back to the version the last update replaced. Doing it again
	 * returns to the newer one.
	 *
	 * @param string $name Block name.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function restore_previous( string $name ): array|WP_Error {
		$post     = self::find( $name );
		$previous = self::previous( $post );
		if ( ! $post || ! $previous ) {
			return self::not_found();
		}
		self::save( $post->ID, $previous, self::versions( $post )['current'] );
		return self::summary( get_post( $post->ID ) );
	}

	/**
	 * Removes a block. Documents that use it keep their settings and show the
	 * values as a table.
	 *
	 * @param string $name Block name.
	 */
	public static function remove( string $name ): bool|WP_Error {
		$post = self::find( $name );
		if ( ! $post || ! wp_delete_post( $post->ID, true ) ) {
			return self::not_found();
		}
		return true;
	}

	public static function not_found(): WP_Error {
		return new WP_Error( 'cortext_custom_block_not_found', __( 'This block isn\'t installed.', 'cortext' ), array( 'status' => 404 ) );
	}

	/**
	 * Checks a manifest and keeps only the parts Cortext knows.
	 *
	 * @param mixed $raw Decoded manifest.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function validate_manifest( mixed $raw ): array|WP_Error {
		$invalid = static fn( string $message ): WP_Error => new WP_Error( 'cortext_custom_block_invalid', $message, array( 'status' => 422 ) );
		if ( ! is_array( $raw ) ) {
			return $invalid( __( 'Couldn\'t read cortext-block.json. Check that it\'s valid JSON.', 'cortext' ) );
		}

		$text  = static fn( string $key, int $max ): string => is_string( $raw[ $key ] ?? null ) ? mb_substr( sanitize_text_field( $raw[ $key ] ), 0, $max ) : '';
		$name  = $text( 'name', 40 );
		$title = $text( 'title', 60 );
		$entry = $text( 'entry', 200 );
		$entry = '' === $entry ? 'index.html' : $entry;
		if ( ! preg_match( '/^[a-z][a-z0-9-]*$/', $name ) ) {
			return $invalid( __( 'The block\'s name can only have lowercase letters, numbers and hyphens.', 'cortext' ) );
		}
		if ( '' === $title || '' === $text( 'version', 20 ) ) {
			return $invalid( __( 'The block needs a title and a version.', 'cortext' ) );
		}
		if ( ! preg_match( '~^[a-z0-9_-]+(/[a-z0-9_-]+)*\.html$~i', $entry ) ) {
			return $invalid( __( 'The block\'s entry has to be an HTML file next to cortext-block.json.', 'cortext' ) );
		}

		$properties = array();
		foreach ( is_array( $raw['properties'] ?? null ) ? $raw['properties'] : array() as $property ) {
			$key   = is_array( $property ) && is_string( $property['key'] ?? null ) ? $property['key'] : '';
			$types = is_array( $property['types'] ?? null ) ? $property['types'] : array();
			if ( ! preg_match( '/^[a-z][a-zA-Z0-9]{0,30}$/', $key ) || ! $types || array_diff( $types, self::PROPERTY_TYPES ) ) {
				return $invalid(
					sprintf(
						/* translators: %s: comma-separated property types. */
						__( 'Each property needs a key and one or more of these types: %s.', 'cortext' ),
						implode( ', ', self::PROPERTY_TYPES )
					)
				);
			}
			$properties[ $key ] = array(
				'key'      => $key,
				'label'    => sanitize_text_field( is_string( $property['label'] ?? null ) ? $property['label'] : $key ),
				'types'    => array_values( $types ),
				'required' => true === ( $property['required'] ?? false ),
			);
		}
		if ( count( $properties ) > self::MAX_PROPERTIES ) {
			return $invalid( __( 'A block can read up to 8 properties.', 'cortext' ) );
		}

		return array(
			'name'        => $name,
			'title'       => $title,
			'description' => $text( 'description', 200 ),
			'version'     => $text( 'version', 20 ),
			'entry'       => $entry,
			'properties'  => array_values( $properties ),
		);
	}

	private static function download( string $url ): string|WP_Error {
		$response = wp_safe_remote_get(
			$url,
			array(
				'timeout'             => 10,
				'redirection'         => 2,
				'limit_response_size' => self::MAX_BYTES + 1,
			)
		);
		$status   = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
		if ( 200 !== $status ) {
			return new WP_Error(
				'cortext_custom_block_unreachable',
				sprintf(
					/* translators: %s: address of a file. */
					__( 'Couldn\'t open %s. Check that anyone with the link can see it.', 'cortext' ),
					$url
				),
				array( 'status' => 422 )
			);
		}
		$body = wp_remote_retrieve_body( $response );
		if ( strlen( $body ) > self::MAX_BYTES ) {
			return new WP_Error( 'cortext_custom_block_too_big', __( 'Each of the block\'s files has to be under 256 KB.', 'cortext' ), array( 'status' => 422 ) );
		}
		return $body;
	}

	private static function find( string $name ): ?WP_Post {
		if ( '' === $name ) {
			return null;
		}
		$posts = get_posts(
			array(
				'post_type'      => self::POST_TYPE,
				'post_status'    => 'publish',
				'name'           => $name,
				'posts_per_page' => 1,
			)
		);
		return $posts[0] ?? null;
	}

	private static function versions( WP_Post $post ): array {
		$versions = get_post_meta( $post->ID, self::META_KEY, true );
		return is_array( $versions ) ? $versions : array();
	}

	private static function previous( ?WP_Post $post ): ?array {
		return $post ? self::versions( $post )['previous'] ?? null : null;
	}

	private static function save( int $post_id, array $current, ?array $previous ): void {
		update_post_meta(
			$post_id,
			self::META_KEY,
			wp_slash(
				array(
					'current'  => $current,
					'previous' => $previous,
				)
			)
		);
	}

	private static function summary( WP_Post $post ): ?array {
		$versions = self::versions( $post );
		if ( empty( $versions['current'] ) ) {
			return null;
		}
		return array_diff_key( $versions['current'], array( 'code' => true ) ) + array(
			'previousVersion' => $versions['previous']['version'] ?? null,
		);
	}
}
