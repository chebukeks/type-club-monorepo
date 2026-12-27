// Temporary Windows installer UI. Runs its own message loop during extraction.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

sealed class UpdateWindow : Form
{
    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Timer timer = new Timer { Interval = 16 };
    readonly Image logo;
    readonly string version;
    readonly float scale;
    readonly string marker;

    [STAThread]
    static void Main(string[] args)
    {
        int pid;
        Version version;
        if (args.Length != 3 || !int.TryParse(args[0], out pid) || !Version.TryParse(args[1], out version)) return;
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        try {
            using (var installer = Process.GetProcessById(pid))
            using (var window = new UpdateWindow(installer, version, args[2] == "1049"))
                if (!installer.HasExited && File.Exists(window.marker)) Application.Run(window);
        } catch (ArgumentException) {
            // A fast installation can finish before the UI starts.
        }
    }

    UpdateWindow(Process installer, Version release, bool russian)
    {
        Text = russian ? "Устанавливаем обновление…" : "Installing update…";
        version = "v" + release;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        DoubleBuffered = true;
        BackColor = Color.White;
        // Creating the form handle before setting its size would center the default window.
        using (var g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
        ClientSize = new Size((int)(368 * scale), (int)(152 * scale));
        using (var outline = Round(0, 0, Width, Height, 16 * scale))
            Region = new Region(outline);
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png"))
        using (var source = Image.FromStream(stream))
            logo = new Bitmap(source);
        marker = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "updating");
        timer.Tick += delegate {
            if (installer.HasExited || !File.Exists(marker)) Close();
            else Invalidate();
        };
        timer.Start();
    }

    static GraphicsPath Round(float x, float y, float width, float height, float radius)
    {
        var path = new GraphicsPath();
        float d = radius * 2;
        path.AddArc(x, y, d, d, 180, 90);
        path.AddArc(x + width - d, y, d, d, 270, 90);
        path.AddArc(x + width - d, y + height - d, d, d, 0, 90);
        path.AddArc(x, y + height - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.ScaleTransform(scale, scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        g.DrawImage(logo, 23, 21, 36, 36);
        using (var ink = new SolidBrush(Color.FromArgb(26, 32, 50)))
        using (var accent = new SolidBrush(Color.FromArgb(98, 121, 227)))
        using (var muted = new SolidBrush(Color.FromArgb(81, 95, 155)))
        using (var pale = new SolidBrush(Color.FromArgb(238, 241, 252)))
        using (var brand = new Font("Segoe UI Semibold", 18, GraphicsUnit.Pixel))
        using (var status = new Font("Segoe UI", 16, GraphicsUnit.Pixel))
        using (var small = new Font("Segoe UI Semibold", 12, GraphicsUnit.Pixel))
        using (var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        using (var track = Round(24, 121, 320, 6, 3))
        using (var border = Round(.5f, .5f, 367, 151, 16))
        using (var pen = new Pen(Color.FromArgb(218, 223, 236))) {
            g.DrawPath(pen, border);
            g.DrawString("Type Club", brand, ink, 66, 26);
            float width = g.MeasureString(version, small).Width + 18;
            using (var badge = Round(344 - width, 27, width, 24, 12))
                g.FillPath(pale, badge);
            g.DrawString(version, small, muted, new RectangleF(344 - width, 26, width, 24), center);
            g.DrawString(Text, status, ink, 21, 76);
            g.FillPath(pale, track);
            // Indeterminate movement, independent of both frame rate and install duration.
            float offset = (float)(116 * (1 - Math.Cos(clock.Elapsed.TotalSeconds * Math.PI)));
            using (var pulse = Round(24 + offset, 121, 88, 6, 3))
                g.FillPath(accent, pulse);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) {
            timer.Dispose();
            logo.Dispose();
        }
        base.Dispose(disposing);
    }
}
