<?php
/**
 * Connects an AI tool on this computer to the desktop site, over MCP.
 *
 * Usage: php relay.php /path/to/site
 *
 * The AI tool starts this and talks to it through standard input and output,
 * one JSON message per line. It works with Cortext closed. It stays running for
 * as long as the AI tool does, so it never opens WordPress itself: every
 * message goes to a message.php process that ends once it answers. That way
 * an app update can replace the site's files between two messages.
 *
 * @package Cortext
 */

if ( 'cli' !== PHP_SAPI ) {
	exit;
}

// Standard output only carries answers.
ini_set( 'display_errors', 'stderr' );

/**
 * Asks the site for the answer to one message.
 *
 * @param string $site  Folder that holds the desktop site.
 * @param string $input Messages to send, one per line.
 * @return string The last line of the answer, or an empty string without one.
 */
function cortext_mcp_ask( string $site, string $input ): string {
	$process = proc_open(
		array( PHP_BINARY, __DIR__ . '/message.php', $site ),
		array( array( 'pipe', 'r' ), array( 'pipe', 'w' ), STDERR ),
		$pipes
	);
	if ( ! $process ) {
		return '';
	}
	fwrite( $pipes[0], $input );
	fclose( $pipes[0] );
	$lines = explode( "\n", trim( (string) stream_get_contents( $pipes[1] ) ) );
	fclose( $pipes[1] );
	proc_close( $process );
	return end( $lines );
}

/**
 * Replaces the site's web addresses with something an AI tool can use. The site
 * has no address that other programs can open, but its files are on this
 * computer, so those turn into their place on disk. The rest only keep the
 * part after the address message.php made up.
 *
 * @param mixed  $value Part of an answer, decoded.
 * @param string $site  Folder that holds the desktop site.
 * @return mixed
 */
function cortext_mcp_localize( $value, string $site ) {
	if ( is_object( $value ) || is_array( $value ) ) {
		foreach ( $value as &$item ) {
			$item = cortext_mcp_localize( $item, $site );
		}
		return $value;
	}
	if ( ! is_string( $value ) ) {
		return $value;
	}
	return preg_replace_callback(
		'~http://127\.0\.0\.1:(\d+)(/[^\s"\'<>()]*)~',
		static function ( array $link ) use ( $site ): string {
			// What the app saved has the address it had then, with another port.
			$uploads = realpath( $site . '/wordpress/wp-content/uploads' );
			$file    = realpath( $site . '/wordpress' . rawurldecode( $link[2] ) );
			// The address can go up with "..", so what counts is where it ends.
			if ( $uploads && $file && str_starts_with( $file, $uploads . DIRECTORY_SEPARATOR ) && is_file( $file ) ) {
				return str_replace( '\\', '/', $file );
			}
			return '1' === $link[1] ? $link[2] : $link[0];
		},
		$value
	);
}

/**
 * Fixes the links in an answer. Tools answer with JSON inside a text, so that
 * one gets decoded too.
 *
 * @param string $answer Answer, as JSON.
 * @param string $site   Folder that holds the desktop site.
 */
function cortext_mcp_fix_links( string $answer, string $site ): string {
	if ( ! str_contains( $answer, '127.0.0.1:' ) ) {
		return $answer;
	}
	$flags   = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION;
	$decoded = json_decode( $answer );
	foreach ( $decoded->result->content ?? array() as $part ) {
		$data = json_decode( $part->text ?? '' );
		if ( is_object( $data ) || is_array( $data ) ) {
			$part->text = json_encode( cortext_mcp_localize( $data, $site ), $flags );
		}
	}
	return json_encode( cortext_mcp_localize( $decoded, $site ), $flags );
}

$cortext_mcp_site       = $argv[1] ?? '';
$cortext_mcp_initialize = '';

while ( false !== ( $cortext_mcp_line = fgets( STDIN ) ) ) {
	$cortext_mcp_line    = trim( $cortext_mcp_line ) . "\n";
	$cortext_mcp_message = json_decode( $cortext_mcp_line, true );
	$cortext_mcp_method  = $cortext_mcp_message['method'] ?? null;
	$cortext_mcp_id      = $cortext_mcp_message['id'] ?? null;

	// Notifications get no answer, and the server does nothing with them.
	if ( "\n" === $cortext_mcp_line || ( $cortext_mcp_method && null === $cortext_mcp_id ) ) {
		continue;
	}

	// The server needs to know who it's talking to, so each process hears the
	// AI tool introduce itself first.
	if ( 'initialize' === $cortext_mcp_method ) {
		$cortext_mcp_initialize = '';
	}
	$cortext_mcp_answer = cortext_mcp_ask( $cortext_mcp_site, $cortext_mcp_initialize . $cortext_mcp_line );
	if ( 'initialize' === $cortext_mcp_method ) {
		$cortext_mcp_initialize = $cortext_mcp_line;
	}

	// Without an answer to this message, the last line is missing or belongs
	// to the introduction.
	$cortext_mcp_decoded = json_decode( $cortext_mcp_answer, true );
	if ( ! is_array( $cortext_mcp_decoded ) || ( $cortext_mcp_decoded['id'] ?? null ) !== $cortext_mcp_id ) {
		$cortext_mcp_answer = json_encode(
			array(
				'jsonrpc' => '2.0',
				'id'      => $cortext_mcp_id,
				'error'   => array(
					'code'    => -32603,
					'message' => "Couldn't get an answer from Cortext. Open the Cortext app to check that it works before trying again.",
				),
			)
		);
	}

	$cortext_mcp_answer = cortext_mcp_fix_links( $cortext_mcp_answer, $cortext_mcp_site );
	fwrite( STDOUT, $cortext_mcp_answer . "\n" );
	fflush( STDOUT );
}
