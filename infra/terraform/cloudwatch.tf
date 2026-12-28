###############################################################################
# CloudWatch alarms — monitor unusual signing activity, executor health.
###############################################################################

variable "alarm_sns_topic_arn" {
  type        = string
  description = "SNS topic to publish alarms (email, Slack, PagerDuty subscription)"
}

# Excessive Sign rate (>50/min) — possible compromised keeper or run-away loop
resource "aws_cloudwatch_metric_alarm" "kms_sign_rate" {
  alarm_name          = "${var.project}-kms-sign-rate-high"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  metric_name         = "Errors"
  namespace           = "AWS/KMS"
  period              = 60
  statistic           = "Sum"
  threshold           = 50
  alarm_description   = "More than 50 KMS.Sign calls/minute — investigate"
  alarm_actions       = [var.alarm_sns_topic_arn]

  dimensions = {
    KeyId = aws_kms_key.master.id
  }
}

# Alarm if anyone tries to schedule deletion of master key
resource "aws_cloudwatch_metric_alarm" "kms_master_deletion_attempt" {
  alarm_name          = "${var.project}-kms-master-deletion-attempt"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  metric_name         = "ScheduleKeyDeletion"
  namespace           = "AWS/KMS"
  period              = 60
  statistic           = "Sum"
  threshold           = 0
  alarm_description   = "Someone is attempting to schedule master KMS key deletion — emergency"
  alarm_actions       = [var.alarm_sns_topic_arn]

  dimensions = {
    KeyId = aws_kms_key.master.id
  }
}
