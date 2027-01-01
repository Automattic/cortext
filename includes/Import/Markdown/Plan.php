<?php
/**
 * Which documents a set of files makes, and where each one goes. It only
 * looks at the paths.
 *
 * Folders with Markdown files become pages, and `Trips.md` next to `Trips/`
 * is that page, as in a folder that stays in sync. Mem's ZIP file has a
 * shape of its own: `notes/` holds every document, and each file in
 * `collections/` lists the ones in that collection.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Upload;

final class Plan {

	/** Name of a Markdown file. */
	private const MARKDOWN = '/\.(?:md|markdown)$/i';

	/** A folder that is one document: its text, with the images it shows. */
	private const BUNDLE = '/\.textbundle$/i';

	/**
	 * Nodes and files by path, and by name, for links. Made when first asked.
	 *
	 * @var array{paths:array<string,array{string,int|string}>,names:array<string,array<int,array{string,int|string,string}>>}|null
	 */
	private ?array $lookup = null;

	/**
	 * A plan as it was made or saved.
	 *
	 * @param string   $title Title of the page that holds everything, or
	 *                        empty when a single document comes in by itself.
	 * @param string   $base  Folder everything is in, ending in `/`, or empty.
	 * @param array[]  $nodes Documents, each after the one that holds it:
	 *                        `path` of its file (empty for a page made for a
	 *                        folder), its `folder` (or empty), `title`,
	 *                        `parent` (an index, or -1 for the top),
	 *                        `collection` and `holds`, whether others are in it.
	 * @param string[] $files Paths of everything else.
	 */
	private function __construct(
		public readonly string $title,
		public readonly string $base,
		public readonly array $nodes,
		public readonly array $files
	) {}

	/**
	 * Plans what a set of files makes.
	 *
	 * @param string[] $paths Paths of the files.
	 * @param string   $name  Name of the ZIP file they came in, or empty.
	 */
	public static function make( array $paths, string $name ): self {
		usort( $paths, 'strnatcasecmp' );
		$texts = array();
		$files = array();
		foreach ( $paths as $path ) {
			$folder = self::folder_of( $path );
			if ( ! preg_match( self::MARKDOWN, $path ) || ( preg_match( self::BUNDLE, $folder ) && ! preg_match( '/^text\./i', wp_basename( $path ) ) ) ) {
				$files[] = $path;
			} else {
				$texts[] = $path;
			}
		}
		if ( array() === $texts ) {
			return new self( '', '', array(), $files );
		}

		$tops = array_unique( array_map( static fn( string $path ): string => strtok( $path, '/' ), $paths ) );
		$base = 1 === count( $tops ) && str_contains( $paths[0], '/' ) && ! preg_match( self::BUNDLE, $tops[0] ) ? $tops[0] . '/' : '';
		$mem  = self::is_from_mem( $paths, $texts, $base );

		$ids   = array();
		$owner = array();
		foreach ( $texts as $path ) {
			// The folder a file stands for: `Trips.md` is the page of `Trips/`.
			$stands_for = self::plain( (string) preg_replace( self::MARKDOWN, '', $path ) );
			if ( ! isset( $owner[ $stands_for ] ) || self::is_md( $path ) ) {
				$owner[ $stands_for ] = $path;
			}
		}
		$nodes = array();
		$holds = array();
		foreach ( $texts as $path ) {
			$holder = self::folder_of( $path );
			if ( preg_match( self::BUNDLE, $holder ) ) {
				$holder = self::folder_of( $holder );
			}
			for ( ; '' !== $holder && $holder . '/' !== $base; $holder = self::folder_of( $holder ) ) {
				$holds[ $holder ] = true;
			}
		}
		if ( $mem ) {
			unset( $holds[ $base . 'notes' ], $holds[ $base . 'collections' ] );
		}
		$pages = array();
		foreach ( array_keys( $holds ) as $folder ) {
			$pages[ (string) $folder ] = $owner[ self::plain( (string) $folder ) ] ?? '';
		}
		foreach ( array_diff( $texts, $pages ) as $path ) {
			$pages[ $path ] = $path;
		}
		uksort( $pages, static fn( $a, $b ): int => array( substr_count( (string) $a, '/' ), 0 ) <=> array( substr_count( (string) $b, '/' ), 0 ) ?: strnatcasecmp( (string) $a, (string) $b ) ); // phpcs:ignore Universal.Operators.DisallowShortTernary.Found
		foreach ( $pages as $key => $path ) {
			$key           = (string) $key;
			$folder        = isset( $holds[ $key ] ) ? $key : '';
			$ids[ $key ]   = count( $nodes );
			$place         = '' === $folder && preg_match( self::BUNDLE, self::folder_of( $path ) ) ? self::folder_of( $path ) : $key;
			$is_collection = $mem && str_starts_with( $path, $base . 'collections/' );
			$nodes[]       = array(
				'path'       => $path,
				'folder'     => $folder,
				'title'      => (string) preg_replace( array( self::MARKDOWN, self::BUNDLE ), '', wp_basename( '' === $path ? $folder : $place ) ),
				'parent'     => $ids[ self::folder_of( $place ) ] ?? -1,
				'collection' => $is_collection,
				'holds'      => '' !== $folder,
			);
		}

		$title = '' !== $name ? $name : rtrim( $base, '/' );
		if ( '' === $title ) {
			$title = 1 === count( $nodes ) ? '' : __( 'Markdown files', 'cortext' );
		}
		return new self( $title, $base, $nodes, $files );
	}

	/**
	 * Whether the files have the shape of Mem's ZIP file.
	 *
	 * @param string[] $paths Every path.
	 * @param string[] $texts Those of Markdown files.
	 * @param string   $base  Folder everything is in.
	 */
	private static function is_from_mem( array $paths, array $texts, string $base ): bool {
		$inside = static fn( string $path ): string => substr( $path, strlen( $base ) );
		foreach ( $paths as $path ) {
			if ( ! preg_match( '#^(?:notes/|attachments/|collections/[^/]+$|export-report\.md$)#', $inside( $path ) ) ) {
				return false;
			}
		}
		return array() !== preg_grep( '#^notes/#', array_map( $inside, $texts ) );
	}

	/**
	 * Whether these are Notion's Markdown files, which end in the id of
	 * their page.
	 */
	public function is_from_notion(): bool {
		$texts = array_filter( array_column( $this->nodes, 'path' ) );
		return count( preg_grep( '/ [0-9a-f]{32}\.md$/', $texts ) ) * 2 >= max( 1, count( $texts ) );
	}

	/**
	 * What a file links to: `node` with its index, or `file` with its path.
	 * Paths go first, from the file and then from the top. Then comes the
	 * name: with several of one name, the one in the same folder, then the
	 * one nearest the top, then the one that ends in `.md`. With a `/` first,
	 * the path is from the top.
	 *
	 * @param string $from Path of the file with the link.
	 * @param string $name What it links to.
	 * @return array{string,int|string}|null
	 */
	public function find( string $from, string $name ): ?array {
		$lookup = $this->lookup ??= $this->index();
		$folder = self::folder_of( $from );
		foreach ( str_starts_with( $name, '/' ) ? array( $this->base ) : array( $folder . '/', $this->base ) as $start ) {
			$path = Upload::safe_path( ( '/' === $start ? '' : $start ) . ltrim( $name, '/' ) );
			foreach ( null === $path ? array() : array( $path, $path . '.md', $path . '.markdown' ) as $try ) {
				if ( isset( $lookup['paths'][ self::plain( $try ) ] ) ) {
					return $lookup['paths'][ self::plain( $try ) ];
				}
			}
		}

		$name  = self::plain( (string) preg_replace( '#^(?:\.{0,2}/)+#', '', str_replace( '\\', '/', $name ) ) );
		$found = array_filter(
			$lookup['names'][ wp_basename( $name ) ] ?? array(),
			static fn( array $one ): bool => str_ends_with( '/' . self::plain( $one[2] ), '/' . $name ) || str_ends_with( '/' . self::plain( (string) preg_replace( self::MARKDOWN, '', $one[2] ) ), '/' . $name )
		);
		usort(
			$found,
			static fn( array $a, array $b ): int => array( self::folder_of( $a[2] ) !== $folder, substr_count( $a[2], '/' ), ! self::is_md( $a[2] ) ) <=> array( self::folder_of( $b[2] ) !== $folder, substr_count( $b[2], '/' ), ! self::is_md( $b[2] ) )
		);
		return array() === $found ? null : array( $found[0][0], $found[0][1] );
	}

	/**
	 * Everything a link can name.
	 */
	private function index(): array {
		$paths = array();
		$names = array();
		$add   = static function ( string $path, string $kind, $what ) use ( &$paths, &$names ): void {
			$paths[ self::plain( $path ) ] ??= array( $kind, $what );
			$name                            = self::plain( wp_basename( $path ) );
			$names[ $name ][]                = array( $kind, $what, $path );
			$bare                            = (string) preg_replace( self::MARKDOWN, '', $name );
			if ( $bare !== $name ) {
				$names[ $bare ][] = array( $kind, $what, $path );
			}
		};
		foreach ( $this->nodes as $index => $node ) {
			if ( '' !== $node['path'] ) {
				$add( $node['path'], 'node', $index );
				if ( preg_match( self::BUNDLE, self::folder_of( $node['path'] ) ) ) {
					$add( (string) preg_replace( self::BUNDLE, '', self::folder_of( $node['path'] ) ) . '.md', 'node', $index );
				}
			}
			if ( '' !== $node['folder'] ) {
				$paths[ self::plain( $node['folder'] ) ] ??= array( 'node', $index );
				if ( '' === $node['path'] ) {
					$add( $node['folder'], 'node', $index );
				}
			}
		}
		foreach ( $this->files as $path ) {
			$add( $path, 'file', $path );
		}
		return array(
			'paths' => $paths,
			'names' => $names,
		);
	}

	/**
	 * A path as it's compared: Macs spell accents in two characters, and
	 * people don't mind upper case.
	 *
	 * @param string $path Path.
	 */
	private static function plain( string $path ): string {
		if ( preg_match( '/^[\x20-\x7E]*$/', $path ) ) {
			return strtolower( $path );
		}
		// Not every host has PHP's intl extension. Without it, accents don't
		// count.
		$path = function_exists( 'normalizer_normalize' )
			? (string) normalizer_normalize( $path )
			: (string) preg_replace( '/\p{Mn}+/u', '', remove_accents( $path ) );
		return mb_strtolower( $path );
	}

	/**
	 * Whether a file ends in `.md`, which goes before `.markdown`.
	 *
	 * @param string $path Path.
	 */
	private static function is_md( string $path ): bool {
		return str_ends_with( strtolower( $path ), '.md' );
	}

	/**
	 * Folder a path is in, or empty at the top.
	 *
	 * @param string $path Path.
	 */
	private static function folder_of( string $path ): string {
		$cut = strrpos( $path, '/' );
		return false === $cut ? '' : substr( $path, 0, $cut );
	}

	/**
	 * The plan as plain data, to save it.
	 *
	 * @return array<string,mixed>
	 */
	public function to_array(): array {
		return array(
			'title' => $this->title,
			'base'  => $this->base,
			'nodes' => $this->nodes,
			'files' => $this->files,
		);
	}

	/**
	 * A plan saved earlier.
	 *
	 * @param array<string,mixed> $saved What `to_array()` gave.
	 */
	public static function from_array( array $saved ): self {
		return new self( (string) ( $saved['title'] ?? '' ), (string) ( $saved['base'] ?? '' ), $saved['nodes'] ?? array(), $saved['files'] ?? array() );
	}
}
