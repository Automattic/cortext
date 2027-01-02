<?php
/**
 * Markdown files someone uploaded to import: a ZIP file, or loose files and
 * folders.
 *
 * Loose files come in one after another as if they were a single file, with
 * a list of their paths and sizes sent first. So both ways share how chunks
 * are sent, checked and sent again, and end up in the same place.
 *
 * Once everything is unpacked, each Markdown file is read to list what's
 * coming. Nothing is made until the import starts.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Upload;
use Cortext\Markdown\FileReading;
use Cortext\Markdown\FrontMatter;
use Cortext\Markdown\Names;
use Cortext\Markdown\Properties;
use Cortext\PostType\Document;
use WP_Error;

final class MarkdownUpload extends Upload {

	protected const OPTION_PREFIX = 'cortext_markdown_import_';

	public const EXPIRE_HOOK = 'cortext_expire_markdown_import';

	protected const MAX_ENTRIES = 50000;

	protected const UNPACKED = 'looking';

	/** Biggest Markdown file read, in bytes. */
	public const MAX_FILE_BYTES = 5 * MB_IN_BYTES;

	/** User meta with the id of the import someone has open. */
	public const CURRENT_META = '_cortext_markdown_import';

	/** Why a file can't be read. */
	public const NOT_TEXT     = 'not_text';
	public const TOO_LARGE    = 'too_large';
	public const ENCODING     = 'encoding';
	public const NOT_FINISHED = 'not_finished';

	/** Why a file wasn't unpacked: its path leads out of the upload. */
	public const IS_OUTSIDE = 'outside';

	/** Entry where Mem lists the collections a document is in. */
	private const COLLECTIONS = 'collections';

	/** Files that hold what was read and how far the import got. */
	private const LOOSE   = 'loose.json';
	private const SKIPPED = 'skipped.txt';
	private const PLAN    = 'plan.json';
	private const LOOKED  = 'looked.txt';
	private const TYPES   = 'types.json';
	private const READING = 'reading.json';

	/**
	 * The collections of the upload, by name, once something asks.
	 *
	 * @var array<string,int>|null
	 */
	private ?array $lists = null;

	/**
	 * The biggest upload the site takes, in bytes.
	 */
	public static function max_bytes(): int {
		/**
		 * Filters how many bytes of Markdown files, or of a ZIP file with
		 * them, the site takes at once. Unpacked, a ZIP file may take three
		 * times as much.
		 *
		 * @param int $bytes Size limit.
		 */
		return (int) apply_filters( 'cortext_markdown_import_max_bytes', self::MAX_BYTES );
	}

	protected static function not_a_zip(): string {
		return __( 'This file isn\'t a ZIP file, or it\'s damaged. Export your documents again and upload the file you get.', 'cortext' );
	}

	protected static function too_big_unpacked(): string {
		return __( 'These files take too much room once unpacked. Import fewer at a time.', 'cortext' );
	}

	/**
	 * Starts an upload of a ZIP file.
	 *
	 * @param string $name Name of the file.
	 * @param int    $size Its size, in bytes.
	 * @return self|WP_Error
	 */
	public static function of_zip( string $name, int $size ) {
		$upload = self::create( $size );
		if ( is_wp_error( $upload ) ) {
			return $upload;
		}
		$upload->state['name'] = (string) preg_replace( '/\.zip$/i', '', self::title( $name ) );
		$upload->open();
		return $upload;
	}

	/**
	 * Starts an upload of loose files.
	 *
	 * @param array<int,array{path:string,size:int}> $files Path of each, with
	 *                                                      the folder it was
	 *                                                      in, and its size,
	 *                                                      in the order
	 *                                                      they're sent.
	 * @return self|WP_Error
	 */
	public static function of_files( array $files ) {
		if ( count( $files ) > self::MAX_ENTRIES ) {
			return new WP_Error(
				'cortext_markdown_import_too_many',
				sprintf(
					/* translators: %s: number of files */
					__( 'These are more files than the site takes at once (%s).', 'cortext' ),
					number_format_i18n( self::MAX_ENTRIES )
				),
				array( 'status' => 413 )
			);
		}
		$upload = self::create( (int) array_sum( array_column( $files, 'size' ) ) );
		if ( is_wp_error( $upload ) ) {
			return $upload;
		}
		if ( ! $upload->write( self::LOOSE, (string) wp_json_encode( $files ) ) ) {
			return $upload->unpack_failed();
		}
		$upload->state['name']   = '';
		$upload->state['loose']  = true;
		$upload->state['offset'] = 0;
		if ( 0 === $upload->state['size'] ) {
			// Empty files have nothing to send.
			$upload->state['status'] = 'unpacking';
		}
		$upload->open();
		return $upload;
	}

	/**
	 * Saves the upload as the one its owner has open.
	 */
	private function open(): void {
		$this->save();
		update_user_meta( get_current_user_id(), self::CURRENT_META, $this->id );
	}

	/**
	 * The import the current user has open, or null.
	 */
	public static function current(): ?self {
		return self::load( (string) get_user_meta( get_current_user_id(), self::CURRENT_META, true ) );
	}

	/**
	 * Text for a title out of a file name.
	 *
	 * @param string $name File name.
	 */
	private static function title( string $name ): string {
		return trim( sanitize_text_field( wp_basename( str_replace( '\\', '/', $name ) ) ) );
	}

	/**
	 * Whether to unpack a file. What systems and apps leave next to
	 * someone's files isn't theirs, and isn't worth mentioning.
	 *
	 * @param string $path Path within the upload.
	 */
	protected static function wants( string $path ): bool {
		foreach ( explode( '/', $path ) as $part ) {
			if ( str_starts_with( $part, '.' ) || '__MACOSX' === $part ) {
				return false;
			}
		}
		// A `.textbundle` folder says what it is in its `info.json`.
		return ! in_array( strtolower( wp_basename( $path ) ), array( 'thumbs.db', 'desktop.ini' ), true ) && ! preg_match( '#\.textbundle/info\.json$#i', $path );
	}

	/**
	 * Where each file goes. Nothing someone wrote is dropped over its name:
	 * characters nobody can see become spaces, and a path that comes again
	 * gets a number, one no other file has. Links lead to the first.
	 *
	 * @param string[] $names Path of each file, as it came.
	 * @return array<int,?string>
	 */
	protected function paths( array $names ): array {
		$paths = array();
		foreach ( $names as $i => $name ) {
			$paths[ $i ] = null;
			// Folders, and the icon macOS keeps for one.
			if ( preg_match( '#(?:[/\\\\]|(?:^|[/\\\\])Icon\r)$#D', $name ) ) {
				continue;
			}
			$clean = (string) preg_replace( array( '/[\x00-\x1F\x7F]+/', '# *(^|[/\\\\]|$) *#' ), array( ' ', '$1' ), $name );
			$path  = self::safe_path( $clean );
			if ( null === $path ) {
				if ( 0 === (int) $this->state['entry'] ) {
					$this->left_out( $clean, self::IS_OUTSIDE );
				}
			} elseif ( self::wants( $path ) ) {
				$paths[ $i ] = $path;
			}
		}

		$taken = array_fill_keys( array_filter( $paths, 'is_string' ), 1 );
		$seen  = array();
		foreach ( $paths as $i => $path ) {
			if ( null === $path || ! isset( $seen[ $path ] ) ) {
				$seen[ (string) $path ] = true;
				continue;
			}
			$end = strlen( pathinfo( $path, PATHINFO_EXTENSION ) );
			$end = $end > 0 ? -$end - 1 : strlen( $path );
			do {
				$again = substr( $path, 0, $end ) . ' ' . ( ++$taken[ $path ] ) . substr( $path, $end );
			} while ( isset( $taken[ $again ] ) );
			$taken[ $again ] = 1;
			$paths[ $i ]     = $again;
		}
		return $paths;
	}

	/**
	 * Goes on without a file that can't be unpacked, and notes it.
	 *
	 * @param string $path Path within the upload.
	 * @param string $why  Why.
	 */
	protected function left_out( string $path, string $why ): ?WP_Error {
		return $this->note( self::SKIPPED, array( $path, $why ) ) ? null : $this->unpack_failed();
	}

	/**
	 * Files that couldn't be unpacked, each with why.
	 *
	 * @return array<string,string>
	 */
	public function skipped(): array {
		return array_column( $this->notes( self::SKIPPED ), 1, 0 );
	}

	/**
	 * Unpacks the files and reads them, until it's done or the time is up.
	 *
	 * @param float $deadline When to stop, as `microtime( true )`.
	 * @return bool|WP_Error True once the list of what's coming is ready.
	 */
	public function unpack( float $deadline ) {
		if ( self::UNPACKED !== $this->state['status'] ) {
			$done = 'unpacking' === $this->state['status'] && isset( $this->state['loose'] ) ? $this->split( $deadline ) : parent::unpack( $deadline );
			if ( true !== $done || self::UNPACKED !== $this->state['status'] ) {
				return $done;
			}
		}
		return $this->look( $deadline );
	}

	/**
	 * Splits what was sent into the loose files it's made of.
	 *
	 * @param float $deadline When to stop.
	 * @return bool|WP_Error
	 */
	private function split( float $deadline ) {
		$files  = (array) json_decode( $this->read( self::LOOSE ), true );
		$paths  = $this->paths( array_column( $files, 'path' ) );
		$folder = $this->folder();
		$sent   = $folder . '/export.zip';
		$saved  = microtime( true );
		// phpcs:disable WordPress.WP.AlternativeFunctions -- Copying a part of a file has no WP_Filesystem equivalent.
		$in = is_file( $sent ) ? fopen( $sent, 'rb' ) : null;
		for ( $i = (int) $this->state['entry'], $first = $i; $i < count( $files ); $i++ ) { // phpcs:ignore Generic.CodeAnalysis.ForLoopWithTestFunctionCall.NotAllowed, Squiz.PHP.DisallowSizeFunctionsInLoops.Found
			$this->state['entry'] = $i;
			if ( $i > $first && microtime( true ) >= $deadline ) {
				$this->save();
				return false;
			}
			if ( microtime( true ) - $saved >= 1 ) {
				$this->save();
				$saved = microtime( true );
			}
			$size = (int) $files[ $i ]['size'];
			$path = $paths[ $i ];
			if ( null !== $path ) {
				$out    = fopen( $this->stored( $path ), 'wb' );
				$copied = 0;
				if ( $out && $in && $size > 0 ) {
					fseek( $in, (int) $this->state['offset'] );
					$copied = stream_copy_to_stream( $in, $out, $size );
				}
				if ( ! $out || ! fclose( $out ) || $copied !== $size || false === file_put_contents( $folder . '/entries.txt', $path . "\n", FILE_APPEND ) ) {
					return $this->unpack_failed();
				}
			}
			$this->state['offset'] += $size;
		}
		if ( $in ) {
			fclose( $in );
			// Saved first, or a request that dies here would look for what
			// it just deleted.
			$this->state['entry'] = count( $files );
			$this->save();
			wp_delete_file( $sent );
		}
		// phpcs:enable
		return $this->finish_unpacking();
	}

	/**
	 * Works out which documents the files make.
	 *
	 * @return true|WP_Error
	 */
	protected function unpacked() {
		$paths = array_values( array_unique( array_filter( explode( "\n", $this->read( 'entries.txt' ) ), 'strlen' ) ) );
		$plan  = Plan::make( $paths, (string) $this->state['name'] );
		if ( array() === $plan->nodes ) {
			return new WP_Error( 'cortext_markdown_import_empty', __( 'There are no Markdown files in here. Their names end in .md.', 'cortext' ) );
		}
		if ( $plan->is_from_notion() ) {
			return new WP_Error( 'cortext_markdown_import_notion', __( 'These files come from Notion. Its HTML export keeps your collections and links: choose HTML when you export, and import that file from Notion.', 'cortext' ) );
		}
		$this->state['next'] = 0;
		return $this->write( self::PLAN, (string) wp_json_encode( $plan->to_array() ) ) ? true : $this->unpack_failed();
	}

	/**
	 * The documents the files make.
	 */
	public function plan(): Plan {
		return Plan::from_array( (array) json_decode( $this->read( self::PLAN ), true ) );
	}

	/**
	 * Reads each Markdown file for what can be told before importing.
	 *
	 * @param float $deadline When to stop.
	 * @return bool|WP_Error
	 */
	private function look( float $deadline ) {
		$nodes = $this->plan()->nodes;
		$seen  = (array) json_decode( $this->read( self::TYPES ), true );
		$first = (int) ( $seen['next'] ?? 0 );
		$types = new EntryTypes( (array) ( $seen['entries'] ?? array() ) );
		$saved = microtime( true );
		$count = count( $nodes );
		// A file still noted as being read took the last request down.
		$reading = (array) json_decode( $this->read( self::READING ), true );
		$died    = (array) ( $reading['died'] ?? array() );
		if ( isset( $reading['node'] ) ) {
			$died[ $reading['node'] ] = ( $died[ $reading['node'] ] ?? 0 ) + 1;
		}
		for ( $i = $first; $i < $count; $i++ ) {
			$is_late = $i > $first && microtime( true ) >= $deadline;
			if ( $is_late || microtime( true ) - $saved >= 1 ) {
				if ( ! $this->keep_types( $i, $types ) || ( $is_late && ! $this->note_reading( null, $died ) ) ) {
					return $this->unpack_failed();
				}
				$saved = microtime( true );
			}
			if ( $is_late ) {
				return false;
			}
			if ( '' === $nodes[ $i ]['path'] ) {
				continue;
			}
			$path = (string) $this->path( $nodes[ $i ]['path'] );
			$why  = '' === $path ? self::NOT_TEXT : ( (int) filesize( $path ) > self::MAX_FILE_BYTES ? self::TOO_LARGE : '' );
			$why  = '' === $why && ( $died[ $i ] ?? 0 ) >= Importer::MAX_TRIES ? self::NOT_FINISHED : $why;
			if ( ! $this->note_reading( $i, $died ) ) {
				return $this->unpack_failed();
			}
			$text = '' === $why ? (string) file_get_contents( $path ) : ''; // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
			if ( '' === $why && ! FileReading::is_text( $text ) ) {
				$why = self::is_in_another_encoding( $text ) ? self::ENCODING : self::NOT_TEXT;
			}
			$look = array(
				'node'   => $i,
				'why'    => $why,
				'empty'  => '' === trim( $text ),
				'hash'   => '' === $path ? '' : (string) sha1_file( $path ),
				'title'  => '',
				'remote' => 0,
				'dated'  => false,
				'lists'  => array(),
				'own'    => false,
			);
			if ( '' === $why ) {
				$data           = FrontMatter::split( $text )[0];
				$found          = $this->entries( $data );
				$look['title']  = self::said_title( $data );
				$look['dated']  = isset( $found['created'] ) || isset( $found['edited'] );
				$look['lists']  = $found['lists'];
				$look['own']    = $types->add( $found['own'] );
				$look['remote'] = (int) preg_match_all( '#!\[[^\]]*\]\(\s*<?https?://|<img\s[^>]*?src\s*=\s*["\']?https?://#i', $text );
			}
			if ( ! $this->note( self::LOOKED, $look ) ) {
				return $this->unpack_failed();
			}
		}
		if ( ! $this->keep_types( $count, $types ) || ! $this->note_reading( null, $died ) ) {
			return $this->unpack_failed();
		}
		$this->state['status'] = 'ready';
		$this->save();
		return true;
	}

	/**
	 * Whether contents that aren't UTF-8 look like text all the same: they
	 * start as UTF-16 does, or have no control characters.
	 *
	 * @param string $contents What the file holds.
	 */
	private static function is_in_another_encoding( string $contents ): bool {
		return in_array( substr( $contents, 0, 2 ), array( "\xFF\xFE", "\xFE\xFF" ), true )
			|| 0 === preg_match( '/[\x00-\x08\x0E-\x1F\x7F]/', $contents );
	}

	/**
	 * Notes which file is about to be read, so a request that dies leaves
	 * word of it.
	 *
	 * @param int|null       $node Node, or null when none is.
	 * @param array<int,int> $died How many requests each one took down.
	 */
	private function note_reading( ?int $node, array $died ): bool {
		return $this->write(
			self::READING,
			(string) wp_json_encode(
				array(
					'node' => $node,
					'died' => $died,
				)
			)
		);
	}

	/**
	 * Saves how far reading got.
	 *
	 * @param int        $next  Next one to read.
	 * @param EntryTypes $types What the front matter said so far.
	 */
	private function keep_types( int $next, EntryTypes $types ): bool {
		return $this->write(
			self::TYPES,
			(string) wp_json_encode(
				array(
					'next'    => $next,
					'entries' => $types->to_array(),
				)
			)
		);
	}

	/**
	 * The title a file gives its document, or empty.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 */
	public static function said_title( array $data ): string {
		$title = $data['title'] ?? '';
		return is_scalar( $title ) && ! is_bool( $title ) ? trim( (string) $title ) : '';
	}

	/**
	 * What a file's front matter is for: the document's dates, the
	 * collections of the upload it goes in, and the rest, which makes
	 * properties. Entries that a collection of this site named in the file
	 * has a property for aren't in the rest.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 * @return array{created:?string,edited:?string,unused:string[],lists:int[],own:array<string,mixed>} `lists` has
	 *                                                                                                   nodes; for the
	 *                                                                                                   rest, see
	 *                                                                                                   `Dates::take()`.
	 */
	public function entries( array $data ): array {
		$found = Dates::take( $data );
		$own   = $found['rest'];
		$lists = array();
		$left  = array();
		foreach ( (array) ( $own[ self::COLLECTIONS ] ?? array() ) as $name ) {
			$list = is_scalar( $name ) ? $this->list_called( (string) $name ) : null;
			if ( null === $list ) {
				$left[] = $name;
			} else {
				$lists[] = $list;
			}
		}
		if ( array() !== $lists ) {
			$own[ self::COLLECTIONS ] = $left;
		}

		$names = array_filter( (array) ( $data[ Properties::TRAITS ] ?? array() ), 'is_string' );
		foreach ( array_filter( Names::collections( $names, array() ) ) as $collection ) {
			foreach ( Document::collection_field_ids( $collection ) as $field ) {
				unset( $own[ Names::title( $field ) ] );
			}
		}
		unset( $found['rest'] );
		return $found + array(
			'lists' => array_values( array_unique( $lists ) ),
			'own'   => $own,
		);
	}

	/**
	 * The collection of the upload with a name, by its file's or by the
	 * title inside. They come before the documents, so they've been read by
	 * the time one names them.
	 *
	 * @param string $name Name.
	 * @return int|null Node.
	 */
	private function list_called( string $name ): ?int {
		if ( null === $this->lists ) {
			$this->lists = array();
			$looks       = $this->looks();
			foreach ( $this->plan()->nodes as $index => $node ) {
				if ( $node['collection'] && '' === ( $looks[ $index ]['why'] ?? '' ) ) {
					$this->lists += array( Plan::plain( $node['title'] ) => $index );
					$this->lists += array( Plan::plain( $looks[ $index ]['title'] ?? '' ) => $index );
				}
			}
			unset( $this->lists[''] );
		}
		return $this->lists[ Plan::plain( trim( $name ) ) ] ?? null;
	}

	/**
	 * What reading said about each file, by its place in the plan.
	 *
	 * @return array<int,array{node:int,why:string,hash:string,title:string,remote:int,dated:bool,lists:int[],own:bool}>
	 */
	public function looks(): array {
		return array_column( $this->notes( self::LOOKED ), null, 'node' );
	}

	/**
	 * The properties the files' front matter makes.
	 *
	 * @return array<int,array{name:string,type:string,options:string[]}>
	 */
	public function properties(): array {
		$seen = (array) json_decode( $this->read( self::TYPES ), true );
		return ( new EntryTypes( (array) ( $seen['entries'] ?? array() ) ) )->properties();
	}

	/**
	 * Name for the collection of the files' front matter: one that isn't
	 * taken for the page that holds everything. A file that comes alone has
	 * no name to lend it.
	 */
	public function collection_title(): string {
		$title = $this->plan()->title;
		return sprintf(
			/* translators: %s: name of the files that were imported, like "Mem export" */
			__( '%s properties', 'cortext' ),
			'' === $title ? __( 'Markdown files', 'cortext' ) : $title
		);
	}

	/**
	 * What's coming, for the screen to show before anything is made.
	 *
	 * @return array{title:string,documents:int,pages:int,collections:int,files:int,dated:int,properties:string[],with_properties:int,collection:string,remote_images:int,unreadable:array<int,array{path:string,why:string}>,skipped:array<int,array{path:string,why:string}>}
	 */
	public function summary(): array {
		$plan       = $this->plan();
		$looks      = $this->looks();
		$unreadable = array();
		$kinds      = array( 'documents' => 0, 'pages' => 0, 'collections' => 0 ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		foreach ( $plan->nodes as $index => $node ) {
			$why = $looks[ $index ]['why'] ?? '';
			if ( '' !== $why ) {
				$unreadable[] = array(
					'path' => $node['path'],
					'why'  => $why,
				);
			}
			if ( '' === $why || $node['holds'] ) {
				++$kinds[ $node['collection'] ? 'collections' : ( '' === $node['path'] ? 'pages' : 'documents' ) ];
			}
		}
		$skipped = array();
		foreach ( $this->skipped() as $path => $why ) {
			$skipped[] = array(
				'path' => (string) $path,
				'why'  => $why,
			);
		}
		return array( 'title' => $plan->title ) + $kinds + array(
			'files'           => count( $plan->files ),
			'dated'           => count( array_filter( array_column( $looks, 'dated' ) ) ),
			'properties'      => array_column( $this->properties(), 'name' ),
			'with_properties' => count( array_filter( array_column( $looks, 'own' ) ) ),
			'collection'      => $this->collection_title(),
			'remote_images'   => (int) array_sum( array_column( $looks, 'remote' ) ),
			'unreadable'      => $unreadable,
			'skipped'         => $skipped,
		);
	}

	/**
	 * How far the import got, or null before it starts.
	 *
	 * @return array<string,mixed>|null
	 */
	public function progress(): ?array {
		return $this->state['import'] ?? null;
	}

	/**
	 * Saves how far the import got.
	 *
	 * @param array<string,mixed> $progress Progress.
	 */
	public function keep( array $progress ): void {
		$this->state['import']  = $progress;
		$this->state['touched'] = time();
		$this->save();
	}

	/**
	 * Ends the import. Its result stays a day longer; its files go.
	 *
	 * @param array<string,mixed> $progress Last progress.
	 */
	public function finish( array $progress ): void {
		$this->state['status'] = 'done';
		$this->keep( $progress );
		self::remove_files( $this->id );
	}

	/**
	 * Deletes the files of an import that ended, in case the request that
	 * ended it died before it could.
	 */
	public function tidy(): void {
		self::remove_files( $this->id );
	}

	/**
	 * Adds a line to one of the lists the import keeps. It starts on a new
	 * one, so it isn't lost with a line a dying request left half written.
	 *
	 * @param string $name  File name.
	 * @param array  $entry What to add.
	 */
	public function note( string $name, array $entry ): bool {
		$line = "\n" . wp_json_encode( $entry ) . "\n";
		return strlen( $line ) === file_put_contents( $this->folder() . '/' . wp_basename( $name ), $line, FILE_APPEND ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
	}

	/**
	 * One of the lists the import keeps. A line a dying request left
	 * half written is left out.
	 *
	 * @param string $name File name.
	 * @return array[]
	 */
	public function notes( string $name ): array {
		$entries = array_map( static fn( string $line ) => json_decode( $line, true ), explode( "\n", $this->read( $name ) ) );
		return array_values( array_filter( $entries, 'is_array' ) );
	}

	/**
	 * Drops the upload. When it was being imported, what's missing goes in
	 * the list of imports.
	 */
	public function discard(): void {
		self::remove( $this->id );
	}

	/**
	 * Deletes an upload and everything known about it.
	 *
	 * @param string $id Upload id.
	 */
	protected static function remove( string $id ): void {
		$state = get_option( self::OPTION_PREFIX . $id );
		if ( is_array( $state ) ) {
			if ( isset( $state['import'] ) && 'done' !== $state['status'] ) {
				Importer::report_unfinished( $id, $state['import'] );
			}
			delete_user_meta( (int) $state['owner'], self::CURRENT_META, $id );
		}
		parent::remove( $id );
	}
}
