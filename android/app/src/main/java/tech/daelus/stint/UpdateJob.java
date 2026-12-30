package tech.daelus.stint;

import android.app.job.JobParameters;
import android.app.job.JobService;

public final class UpdateJob extends JobService {
    @Override public boolean onStartJob(JobParameters p) { Updater.check(this, () -> { Updater.tell(this); jobFinished(p, false); }); return true; }
    @Override public boolean onStopJob(JobParameters p) { return true; }
}
