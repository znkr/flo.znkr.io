package command

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"
)

func TestFlagInheritance(t *testing.T) {
	flagA := StringFlag("a", "defA", "flag a")
	flagB := IntFlag("b", 10, "flag b")

	var gotA string
	var gotB int

	parent := Command{
		Name:  "parent",
		Short: "parent command",
		Flags: []Flag{flagA, flagB},
		Children: []Command{
			{
				Name:  "child",
				Short: "child command",
				Flags: []Flag{flagA, flagB},
				Run: func(ctx context.Context, _ *Env, _ []string) error {
					gotA = GetFlag(ctx, flagA)
					gotB = GetFlag(ctx, flagB)
					return nil
				},
			},
		},
	}

	tests := []struct {
		name  string
		args  []string
		wantA string
		wantB int
	}{
		{
			name:  "defaults",
			args:  []string{"child"},
			wantA: "defA",
			wantB: 10,
		},
		{
			name:  "inherited_from_parent",
			args:  []string{"-a", "fromParent", "-b", "42", "child"},
			wantA: "fromParent",
			wantB: 42,
		},
		{
			name:  "child_overrides_parent",
			args:  []string{"-a", "fromParent", "-b", "42", "child", "-a", "fromChild"},
			wantA: "fromChild",
			wantB: 42,
		},
		{
			name:  "child_only",
			args:  []string{"child", "-b", "7"},
			wantA: "defA",
			wantB: 7,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotA, gotB = "", 0
			if err := parent.Execute(context.Background(), &Env{}, tc.args); err != nil {
				t.Fatalf("Execute(%v) = %v", tc.args, err)
			}
			if gotA != tc.wantA || gotB != tc.wantB {
				t.Fatalf("got (a=%q, b=%d), want (a=%q, b=%d)", gotA, gotB, tc.wantA, tc.wantB)
			}
		})
	}
}

func TestHasFlag(t *testing.T) {
	flagA := StringFlag("a", "defA", "flag a")
	flagB := IntFlag("b", 10, "flag b")

	if HasFlag(context.Background(), flagA) {
		t.Fatal("HasFlag(Background, flagA) = true, want false")
	}

	var hasA, hasB bool
	parent := Command{
		Name:  "parent",
		Short: "parent command",
		Flags: []Flag{flagA, flagB},
		Children: []Command{
			{
				Name:  "child",
				Short: "child command",
				Flags: []Flag{flagA, flagB},
				Run: func(ctx context.Context, _ *Env, _ []string) error {
					hasA = HasFlag(ctx, flagA)
					hasB = HasFlag(ctx, flagB)
					return nil
				},
			},
		},
	}

	tests := []struct {
		name     string
		args     []string
		wantHasA bool
		wantHasB bool
	}{
		{
			name:     "none_set",
			args:     []string{"child"},
			wantHasA: false,
			wantHasB: false,
		},
		{
			name:     "explicit_default_value",
			args:     []string{"child", "-a", "defA"},
			wantHasA: true,
			wantHasB: false,
		},
		{
			name:     "inherited_from_parent",
			args:     []string{"-b", "10", "child"},
			wantHasA: false,
			wantHasB: true,
		},
		{
			name:     "both_set",
			args:     []string{"-a", "", "child", "-b", "7"},
			wantHasA: true,
			wantHasB: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			hasA, hasB = false, false
			if err := parent.Execute(context.Background(), &Env{}, tc.args); err != nil {
				t.Fatalf("Execute(%v) = %v", tc.args, err)
			}
			if hasA != tc.wantHasA || hasB != tc.wantHasB {
				t.Fatalf("got (hasA=%v, hasB=%v), want (hasA=%v, hasB=%v)", hasA, hasB, tc.wantHasA, tc.wantHasB)
			}
		})
	}
}

func TestDefaultChildAndAcceptArgs(t *testing.T) {
	flagA := StringFlag("a", "def", "flag a")
	var ran string
	var gotA string
	var gotArgs []string

	parent := Command{
		Name:         "parent",
		Short:        "parent command",
		DefaultChild: "all",
		Flags:        []Flag{flagA},
		Children: []Command{
			{
				Name:  "all",
				Short: "run all",
				Flags: []Flag{flagA},
				Run: func(ctx context.Context, _ *Env, _ []string) error {
					ran = "all"
					gotA = GetFlag(ctx, flagA)
					return nil
				},
			},
			{
				Name:       "args",
				Short:      "accepts args",
				AcceptArgs: true,
				Run: func(_ context.Context, _ *Env, args []string) error {
					ran = "args"
					gotArgs = args
					return nil
				},
			},
		},
	}

	if err := parent.Execute(context.Background(), &Env{}, []string{"-a", "val"}); err != nil {
		t.Fatalf("Execute(default child) = %v", err)
	}
	if ran != "all" || gotA != "val" {
		t.Fatalf("got (ran=%q, a=%q), want (all, val)", ran, gotA)
	}

	if err := parent.Execute(context.Background(), &Env{}, []string{"args", "x", "y"}); err != nil {
		t.Fatalf("Execute(accept args) = %v", err)
	}
	if ran != "args" || len(gotArgs) != 2 || gotArgs[0] != "x" || gotArgs[1] != "y" {
		t.Fatalf("got (ran=%q, args=%v), want (args, [x y])", ran, gotArgs)
	}

	for _, args := range [][]string{{"bogus"}, {"all", "extra"}} {
		err := parent.Execute(context.Background(), &Env{}, args)
		if err == nil {
			t.Fatalf("Execute(%v) = nil, want *UsageError", args)
		}
		if _, ok := errors.AsType[*UsageError](err); !ok {
			t.Fatalf("Execute(%v) error = %T, want *UsageError", args, err)
		}
	}
}

func TestHelpFlagRendersSubcommandHelp(t *testing.T) {
	parent := Command{
		Name:  "site",
		Short: "root",
		Children: []Command{
			{
				Name:  "serve",
				Short: "serve site",
				Run:   func(context.Context, *Env, []string) error { return nil },
			},
		},
	}

	var stdout bytes.Buffer
	if err := parent.Execute(context.Background(), &Env{Stdout: &stdout}, []string{"serve", "-h"}); err != nil {
		t.Fatalf("Execute(serve -h) = %v", err)
	}
	if !strings.Contains(stdout.String(), "site serve — serve site") {
		t.Fatalf("help output missing header:\n%s", stdout.String())
	}
}

func TestValidate(t *testing.T) {
	noop := func(context.Context, *Env, []string) error { return nil }

	tests := []struct {
		name    string
		cmd     Command
		wantErr bool
	}{
		{
			name: "valid",
			cmd: Command{
				Name:  "root",
				Short: "root command",
				Flags: []Flag{StringFlag("a", "", "flag a"), IntFlag("b", 1, "flag b")},
				Run:   noop,
			},
		},
		{
			name: "empty_name",
			cmd: Command{
				Short: "no name",
				Run:   noop,
			},
			wantErr: true,
		},
		{
			name: "duplicate_flag",
			cmd: Command{
				Name:  "root",
				Short: "root command",
				Flags: []Flag{StringFlag("a", "", "first"), IntFlag("a", 0, "second")},
				Run:   noop,
			},
			wantErr: true,
		},
		{
			name: "duplicate_child",
			cmd: Command{
				Name:  "root",
				Short: "root command",
				Children: []Command{
					{Name: "sub", Short: "first", Run: noop},
					{Name: "sub", Short: "second", Run: noop},
				},
			},
			wantErr: true,
		},
		{
			name: "not_runnable",
			cmd: Command{
				Name:  "root",
				Short: "no run or children",
			},
			wantErr: true,
		},
		{
			name: "missing_short",
			cmd: Command{
				Name: "root",
				Run:  noop,
			},
			wantErr: true,
		},
		{
			name: "missing_default_child",
			cmd: Command{
				Name:         "root",
				Short:        "root command",
				DefaultChild: "missing",
				Children:     []Command{{Name: "sub", Short: "sub", Run: noop}},
			},
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.cmd.Validate()
			if (err != nil) != tc.wantErr {
				t.Fatalf("Validate() = %v, wantErr %v", err, tc.wantErr)
			}
		})
	}
}

func TestFlagDefault(t *testing.T) {
	tests := []struct {
		flag Flag
		want string
	}{
		{BoolFlag("b", false, "bool false"), "false"},
		{BoolFlag("bt", true, "bool true"), "true"},
		{StringFlag("s", "", "empty string"), ""},
		{StringFlag("sg", "go", "go bin"), "go"},
		{IntFlag("i", 1000, "sample"), "1000"},
	}
	for _, tc := range tests {
		if got := tc.flag.Default(); got != tc.want {
			t.Errorf("%s.Default() = %q, want %q", tc.flag.Name(), got, tc.want)
		}
	}
}

func testRoot() Command {
	noop := func(context.Context, *Env, []string) error { return nil }
	return Command{
		Name:     "site",
		Synopsis: "<command> [args]",
		Short:    "root description",
		Children: []Command{
			{
				Name:     "serve",
				Synopsis: "[dir]",
				Short:    "serve site",
				Long:     "Extended help for serve.",
				Flags: []Flag{
					IntFlag("port", 8080, "listen port"),
					StringFlag("host", "localhost", "listen host"),
					StringFlag("out", "", "output file"),
					BoolFlag("drafts", false, "list drafts"),
				},
				Run: noop,
			},
		},
	}
}

func TestUsage(t *testing.T) {
	out := Usage(testRoot())
	for _, want := range []string{"site — root description", "serve [dir]", "-h, -help"} {
		if !strings.Contains(out, want) {
			t.Errorf("Usage missing %q:\n%s", want, out)
		}
	}
}

func TestForCommandDefaultsAndErrors(t *testing.T) {
	root := testRoot()

	out, err := ForCommand(root, "serve")
	if err != nil {
		t.Fatalf("ForCommand(serve) = %v", err)
	}
	for _, want := range []string{
		"site serve [flags] [dir]",
		"Extended help for serve.",
		"listen port (default 8080)",
		"listen host (default localhost)",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("ForCommand(serve) missing %q:\n%s", want, out)
		}
	}
	for _, unwanted := range []string{
		"output file (default",
		"list drafts (default",
	} {
		if strings.Contains(out, unwanted) {
			t.Errorf("ForCommand(serve) unexpectedly contains %q:\n%s", unwanted, out)
		}
	}

	if _, err := ForCommand(root, "unknown"); err == nil {
		t.Fatal("ForCommand(unknown) = nil, want error")
	} else if _, ok := errors.AsType[*UsageError](err); !ok {
		t.Errorf("ForCommand(unknown) error type = %T, want *UsageError", err)
	}

	if _, err := ForCommand(root, "serve", "unknown"); err == nil {
		t.Fatal("ForCommand(serve, unknown) = nil, want error")
	} else if _, ok := errors.AsType[*UsageError](err); !ok {
		t.Errorf("ForCommand(serve, unknown) error type = %T, want *UsageError", err)
	}
}

func TestHelpCommand(t *testing.T) {
	root := testRoot()
	cmd := HelpCommand(func() Command { return root })

	var stdout bytes.Buffer
	e := &Env{Stdout: &stdout}
	if err := cmd.Execute(context.Background(), e, []string{"serve"}); err != nil {
		t.Fatalf("help serve failed: %v", err)
	}
	if !strings.Contains(stdout.String(), "site serve") {
		t.Errorf("help output missing command header:\n%s", stdout.String())
	}
}
