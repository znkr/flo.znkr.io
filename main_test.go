package main

import (
	"bytes"
	"context"
	"strings"
	"testing"

	"flo.znkr.io/internal/command"
)

func TestCommandTreeValid(t *testing.T) {
	if err := root.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestHelpAndUnknownCommand(t *testing.T) {
	var stdout, stderr bytes.Buffer
	e := &command.Env{Stdout: &stdout, Stderr: &stderr, Getenv: func(string) string { return "" }}

	if code := run(context.Background(), e, nil); code != 0 {
		t.Fatalf("run(nil) = %d, want 0", code)
	}
	for _, want := range []string{"serve", "pack", "help"} {
		if !strings.Contains(stdout.String(), want) {
			t.Errorf("usage missing %q:\n%s", want, stdout.String())
		}
	}

	stdout.Reset()
	stderr.Reset()
	if code := run(context.Background(), e, []string{"-h"}); code != 0 {
		t.Fatalf("run(-h) = %d, want 0", code)
	}
	if !strings.Contains(stdout.String(), "site —") {
		t.Errorf("run(-h) missing root header:\n%s", stdout.String())
	}

	stdout.Reset()
	stderr.Reset()
	if code := run(context.Background(), e, []string{"serve", "-h"}); code != 0 {
		t.Fatalf("run(serve -h) = %d, want 0", code)
	}
	for _, want := range []string{"site serve", "-drafts"} {
		if !strings.Contains(stdout.String(), want) {
			t.Errorf("serve help missing %q:\n%s", want, stdout.String())
		}
	}

	stdout.Reset()
	stderr.Reset()
	if code := run(context.Background(), e, []string{"help", "pack"}); code != 0 {
		t.Fatalf("run(help pack) = %d, want 0", code)
	}
	if !strings.Contains(stdout.String(), "site pack <file>") {
		t.Errorf("help pack missing signature:\n%s", stdout.String())
	}

	for _, args := range [][]string{
		{"bogus"},
		{"-bogus"},
		{"serve", "-bogus"},
		{"serve", "extra"},
		{"pack"},
		{"pack", "a", "b"},
	} {
		stdout.Reset()
		stderr.Reset()
		if code := run(context.Background(), e, args); code != 2 {
			t.Errorf("run(%v) = %d, want 2 (stderr=%q)", args, code, stderr.String())
		}
	}
}
